import type { Database, Deps } from "./ports.ts";
import { CONFIRM_TTL, promoteWaitlist } from "./subscribers.ts";
import { DAY, isoAfter } from "./time.ts";

export async function cleanup({ db, config, now }: Deps): Promise<void> {
  const date = now();
  await db.batch([
    // Cadastro pendente só sai depois que o link dele venceu; a confirmação pode ter esperado na fila.
    db
      .prepare(
        `DELETE FROM persons WHERE status = 'pending' AND requested_at < ?1 AND NOT EXISTS (
           SELECT 1 FROM messages m WHERE m.person_id = persons.id
             AND ((m.status IN ('queued', 'sending') AND m.created_at >= ?2) OR m.token_expires_at > ?3))`,
      )
      .bind(isoAfter(date, -CONFIRM_TTL), isoAfter(date, -7 * DAY), Math.floor(date.getTime() / 1000)),
    db
      .prepare("UPDATE messages SET status = 'failed' WHERE status IN ('queued', 'sending') AND created_at < ?1")
      .bind(isoAfter(date, -7 * DAY)),
    db.prepare("DELETE FROM messages WHERE created_at < ?1").bind(isoAfter(date, -30 * DAY)),
    db.prepare("DELETE FROM rate_limits WHERE expires_at < ?1").bind(date.toISOString()),
    ...promoteWaitlist(db, config.ACTIVE_SUBSCRIBERS_LIMIT, date),
  ]);
}

const BACKUP_TABLES = ["sources", "calls", "persons", "interests", "messages", "deliveries"] as const;

/** Leitura em uma transação, para as tabelas ficarem coerentes entre si. */
export async function exportBackup(db: Database, now: Date): Promise<string> {
  const results = await db.batch(BACKUP_TABLES.map((table) => db.prepare(`SELECT * FROM ${table}`)));
  const tables = Object.fromEntries(BACKUP_TABLES.map((table, i) => [table, results[i]!.results]));
  return JSON.stringify({ version: 1, createdAt: now.toISOString(), tables });
}
