import { overdueSql } from "./calls.ts";
import { alertEmail, confirmEmail, manageEmail, promotedEmail, type AlertCall, type Content } from "./email-templates.ts";
import type { Database, Deps, SendResult } from "./ports.ts";
import { CONFIRM_TTL } from "./subscribers.ts";
import { DAY, isoAfter, localNow, MINUTE } from "./time.ts";
import { createToken } from "./tokens.ts";

/** Alertas têm o resto do limite diário garantido. */
const NON_ALERT_DAILY_LIMIT = 20;
/** Bem maior que o tempo limite de um envio (15 s). */
const LEASE = 2 * MINUTE;
/** Com a espera abaixo dá cerca de 11 h: dentro das 24 h de validade da chave de idempotência do Resend. */
const MAX_ATTEMPTS = 10;
const backoff = (attempts: number) => Math.min(5 * 2 ** (attempts - 1), 120) * MINUTE;

interface Claimed {
  id: string;
  kind: "alert" | "confirm" | "manage" | "promoted";
  attempts: number;
  snapshot: string;
  token_expires_at: number;
  person_id: string;
  email: string;
  token_version: number;
}

/**
 * Reserva um envio por vez, num único comando atômico: escolhe, ocupa a cota do dia e congela o conteúdo.
 * Se o processo morrer entre enviar e gravar, a reserva vence e a repetição sai idêntica, com a mesma
 * chave de idempotência; o Resend responde "já enviado" sem duplicar.
 */
function claim({ db, config }: Deps, leaseId: string, now: Date): Promise<Claimed | null> {
  return db
    .prepare(
      `UPDATE messages SET
         status = 'sending', lease_id = ?1, lease_until = ?2, attempts = attempts + 1, send_day = ?4,
         token_expires_at = coalesce(token_expires_at, iif(kind = 'confirm', ?5, 0)),
         snapshot = coalesce(snapshot, (
           SELECT json_group_array(json_object(
             'universityId', university_id, 'callNumber', call_number, 'title', title, 'sourceUrl', source_url,
             'documentUrl', document_url, 'deadlineDate', deadline_date, 'deadlineTime', deadline_time,
             'deadlineConfidence', deadline_confidence))
           FROM (SELECT c.* FROM deliveries d JOIN calls c ON c.id = d.call_id
                 WHERE d.message_id = messages.id AND NOT ${overdueSql("c", "?6")}
                 ORDER BY c.university_id, c.call_number, c.id)))
       WHERE id = (
         SELECT id FROM messages m
         WHERE person_id IS NOT NULL AND attempts < ?7
           AND ((status = 'queued' AND next_attempt_at <= ?3) OR (status = 'sending' AND lease_until <= ?3))
           AND (send_day IS ?4 OR (
             (SELECT count(*) FROM messages WHERE send_day = ?4) < ?8
             AND (kind = 'alert' OR (SELECT count(*) FROM messages WHERE send_day = ?4 AND kind <> 'alert') < ?9)))
         ORDER BY kind = 'alert' DESC, next_attempt_at, id LIMIT 1)
       RETURNING id, kind, attempts, snapshot, token_expires_at, person_id,
         (SELECT email FROM persons WHERE id = person_id) AS email,
         (SELECT token_version FROM persons WHERE id = person_id) AS token_version`,
    )
    .bind(
      leaseId,
      isoAfter(now, LEASE),
      now.toISOString(),
      now.toISOString().slice(0, 10),
      Math.floor((now.getTime() + CONFIRM_TTL) / 1000),
      localNow(now),
      MAX_ATTEMPTS,
      config.EMAIL_DAILY_LIMIT,
      NON_ALERT_DAILY_LIMIT,
    )
    .first<Claimed>();
}

const isOverdue = (call: AlertCall, local: string) =>
  call.deadlineConfidence === "high" && `${call.deadlineDate} ${call.deadlineTime ?? "23:59"}` < local;

async function send({ config, sendEmail }: Deps, message: Claimed, calls: AlertCall[]): Promise<SendResult> {
  const { TOKEN_SECRET: secret, PUBLIC_BASE_URL: base } = config;
  const claims = { personId: message.person_id, version: message.token_version };
  const manageUrl = `${base}/gerenciar#token=${await createToken(secret, "manage", claims)}`;
  let content: Content;
  if (message.kind === "alert") content = alertEmail(calls, manageUrl);
  else if (message.kind === "manage") content = manageEmail(manageUrl);
  else if (message.kind === "promoted") content = promotedEmail(manageUrl);
  else content = confirmEmail(`${base}/confirmar#token=${await createToken(secret, "confirm", claims, message.token_expires_at)}`);

  try {
    return await sendEmail({
      ...content,
      to: message.email,
      idempotencyKey: message.id,
      headers: {
        "List-Unsubscribe": `<${base}/api/unsubscribe?token=${await createToken(secret, "unsubscribe", claims)}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
  } catch {
    // Rede ou tempo esgotado: o provedor pode ter recebido.
    return "retry";
  }
}

/** Devolve quantos e-mails saíram. `pauseMs` respeita o limite por segundo do provedor. */
export async function processQueue(deps: Deps, options: { max: number; pauseMs: number }): Promise<number> {
  const { db, now } = deps;
  let sent = 0;
  for (let i = 0; i < options.max; i++) {
    const leaseId = crypto.randomUUID();
    const message = await claim(deps, leaseId, now());
    if (!message) break;

    const calls = JSON.parse(message.snapshot) as AlertCall[];
    const local = localNow(now());
    if (message.kind === "alert" && calls.every((call) => isOverdue(call, local))) {
      // Venceu na fila ou a pessoa retirou a universidade. Sem tentativa anterior, devolve a cota.
      await db
        .prepare("UPDATE messages SET status = 'cancelled', send_day = iif(attempts = 1, NULL, send_day) WHERE id = ?1 AND lease_id = ?2")
        .bind(message.id, leaseId)
        .run();
      continue;
    }

    const result = await send(deps, message, calls);
    const at = now();
    if (result === "sent") {
      sent++;
      await db
        .prepare("UPDATE messages SET status = 'sent', sent_at = ?3 WHERE id = ?1 AND lease_id = ?2")
        .bind(message.id, leaseId, at.toISOString())
        .run();
    } else if (result === "throttled" || result === "unauthorized") {
      // Certamente não saiu: não gasta tentativa nem cota.
      await db
        .prepare(
          `UPDATE messages SET status = 'queued', attempts = attempts - 1, send_day = NULL, next_attempt_at = ?3
           WHERE id = ?1 AND lease_id = ?2`,
        )
        .bind(message.id, leaseId, isoAfter(at, 15 * MINUTE))
        .run();
    } else {
      const failed = result === "rejected" || message.attempts >= MAX_ATTEMPTS;
      await db
        .prepare("UPDATE messages SET status = ?3, next_attempt_at = ?4 WHERE id = ?1 AND lease_id = ?2")
        .bind(message.id, leaseId, failed ? "failed" : "queued", isoAfter(at, backoff(message.attempts)))
        .run();
    }
    if (result !== "sent") {
      console.error(JSON.stringify({ event: "email_not_sent", messageId: message.id, kind: message.kind, result, attempt: message.attempts }));
    }
    if (result === "throttled") break;
    if (options.pauseMs) await new Promise((resolve) => setTimeout(resolve, options.pauseMs));
  }
  return sent;
}

/** Alerta descartado nas últimas 24 h: alguém deixou de ser avisado e isso precisa virar alarme. */
export async function hasLostAlerts(db: Database, now: Date): Promise<boolean> {
  const lost = await db
    .prepare("SELECT 1 AS lost FROM messages WHERE status = 'failed' AND next_attempt_at > ?1 AND kind = 'alert' LIMIT 1")
    .bind(isoAfter(now, -DAY))
    .first();
  return lost !== null;
}
