import type { UniversityId } from "@fui-chamado/shared";
import type { Database, Deps, Statement } from "./ports.ts";
import { hmac, type TokenClaims } from "./tokens.ts";
import { DAY, HOUR, isoAfter, MINUTE } from "./time.ts";

const SIGNUPS_PER_IP_PER_HOUR = 20;
const EMAILS_PER_PERSON_PER_DAY = 3;
const EMAIL_COOLDOWN = 10 * MINUTE;
export const CONFIRM_TTL = 2 * DAY;

export interface Person {
  id: string;
  email: string;
  status: "pending" | "active" | "waitlist";
  token_version: number;
}

/** Guarda só um HMAC que muda a cada hora, nunca o IP. */
export async function allowSignup({ db, config, now }: Deps, ip: string): Promise<boolean> {
  const date = now();
  const hour = date.toISOString().slice(0, 13);
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, hits, expires_at) VALUES (?1, 1, ?2)
       ON CONFLICT (bucket) DO UPDATE SET hits = hits + 1 RETURNING hits`,
    )
    .bind(await hmac(config.TOKEN_SECRET, `ip:${hour}:${ip}`), isoAfter(date, HOUR))
    .first<{ hits: number }>();
  return row!.hits <= SIGNUPS_PER_IP_PER_HOUR;
}

/**
 * Os mesmos comandos rodam para qualquer e-mail, para o tempo de resposta não revelar quem está cadastrado.
 * Quem já confirmou não é alterado: recebe apenas o link de gestão.
 */
export async function requestSubscription({ db, now }: Deps, email: string, universityIds: UniversityId[]): Promise<void> {
  const date = now();
  const nowIso = date.toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO persons (id, email, status, requested_at) VALUES (?1, ?2, 'pending', ?3)
         ON CONFLICT (email) DO UPDATE SET requested_at = excluded.requested_at WHERE status = 'pending'`,
      )
      .bind(crypto.randomUUID(), email, nowIso),
    db
      .prepare("DELETE FROM interests WHERE person_id = (SELECT id FROM persons WHERE email = ?1 AND status = 'pending')")
      .bind(email),
    db
      .prepare(
        `INSERT INTO interests (person_id, university_id)
         SELECT p.id, u.value FROM persons p JOIN json_each(?2) u WHERE p.email = ?1 AND p.status = 'pending'`,
      )
      .bind(email, JSON.stringify(universityIds)),
    db
      .prepare(
        `INSERT INTO messages (id, person_id, kind, next_attempt_at, created_at)
         SELECT ?2, p.id, iif(p.status = 'pending', 'confirm', 'manage'), ?3, ?3 FROM persons p
         WHERE p.email = ?1
           AND (SELECT count(*) FROM messages WHERE person_id = p.id AND kind <> 'alert' AND created_at > ?4) < ?5
           AND NOT EXISTS (
             SELECT 1 FROM messages WHERE person_id = p.id AND kind <> 'alert'
               AND (created_at > ?6 OR status IN ('queued', 'sending')))`,
      )
      .bind(email, crypto.randomUUID(), nowIso, isoAfter(date, -DAY), EMAILS_PER_PERSON_PER_DAY, isoAfter(date, -EMAIL_COOLDOWN)),
  ]);
}

/** Repetir a confirmação devolve o estado atual. null = pessoa inexistente ou link revogado. */
export async function confirmPerson({ db, config, now }: Deps, claims: TokenClaims): Promise<Person | null> {
  const results = await db.batch<Person>([
    db
      .prepare(
        `UPDATE persons SET confirmed_at = ?3,
           status = iif((SELECT count(*) FROM persons WHERE status = 'active') < ?4, 'active', 'waitlist')
         WHERE id = ?1 AND token_version = ?2 AND status = 'pending'`,
      )
      .bind(claims.personId, claims.version, now().toISOString(), config.ACTIVE_SUBSCRIBERS_LIMIT),
    db
      .prepare(
        `DELETE FROM messages WHERE person_id = ?1 AND kind = 'confirm' AND status = 'queued'
           AND EXISTS (SELECT 1 FROM persons WHERE id = ?1 AND status <> 'pending')`,
      )
      .bind(claims.personId),
    db.prepare("SELECT * FROM persons WHERE id = ?1 AND token_version = ?2").bind(claims.personId, claims.version),
  ]);
  return results[2]!.results[0] ?? null;
}

export async function findConfirmed(db: Database, claims: TokenClaims): Promise<Person | null> {
  return db
    .prepare("SELECT * FROM persons WHERE id = ?1 AND token_version = ?2 AND status <> 'pending'")
    .bind(claims.personId, claims.version)
    .first<Person>();
}

export async function getInterests(db: Database, personId: string): Promise<UniversityId[]> {
  const { results } = await db
    .prepare("SELECT university_id FROM interests WHERE person_id = ?1 ORDER BY university_id")
    .bind(personId)
    .all<{ university_id: UniversityId }>();
  return results.map((row) => row.university_id);
}

export async function setInterests(db: Database, personId: string, universityIds: UniversityId[]): Promise<void> {
  const ids = JSON.stringify(universityIds);
  await db.batch([
    db.prepare("DELETE FROM interests WHERE person_id = ?1").bind(personId),
    db
      .prepare(
        `INSERT INTO interests (person_id, university_id)
         SELECT p.id, u.value FROM persons p JOIN json_each(?2) u WHERE p.id = ?1`,
      )
      .bind(personId, ids),
    // Alertas ainda não tentados das universidades retiradas deixam de sair.
    db
      .prepare(
        `DELETE FROM deliveries WHERE person_id = ?1
           AND call_id IN (SELECT id FROM calls WHERE university_id NOT IN (SELECT value FROM json_each(?2)))
           AND message_id IN (SELECT id FROM messages WHERE person_id = ?1 AND status = 'queued' AND snapshot IS NULL)`,
      )
      .bind(personId, ids),
  ]);
}

/** Apaga os dados e passa a vaga adiante. Não faz nada se a pessoa já saiu. */
export async function deletePerson({ db, config, now }: Deps, claims: TokenClaims): Promise<void> {
  const { personId, version } = claims;
  await db.batch([
    db
      .prepare(
        `DELETE FROM messages WHERE person_id = ?1 AND status = 'queued'
           AND EXISTS (SELECT 1 FROM persons WHERE id = ?1 AND token_version = ?2)`,
      )
      .bind(personId, version),
    db.prepare("DELETE FROM persons WHERE id = ?1 AND token_version = ?2").bind(personId, version),
    ...promoteWaitlist(db, config.ACTIVE_SUBSCRIBERS_LIMIT, now()),
  ]);
}

/** Preenche as vagas livres por ordem de confirmação e avisa quem entrou. */
export function promoteWaitlist(db: Database, limit: number, now: Date): Statement[] {
  const nowIso = now.toISOString();
  return [
    db
      .prepare(
        `UPDATE persons SET status = 'active', promoted_at = ?2 WHERE id IN (
           SELECT id FROM persons WHERE status = 'waitlist' ORDER BY confirmed_at, id
           LIMIT max(0, ?1 - (SELECT count(*) FROM persons WHERE status = 'active')))`,
      )
      .bind(limit, nowIso),
    db
      .prepare(
        `INSERT INTO messages (id, person_id, kind, next_attempt_at, created_at)
         SELECT lower(hex(randomblob(16))), p.id, 'promoted', ?1, ?1 FROM persons p
         WHERE p.promoted_at = ?1
           AND NOT EXISTS (SELECT 1 FROM messages WHERE person_id = p.id AND kind = 'promoted')`,
      )
      .bind(nowIso),
  ];
}
