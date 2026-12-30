import { UNIVERSITIES, type CollectorReport, type Deadline, type PublicCall, type ReportResponse, type UniversityId, type UniversityStatus } from "@fui-chamado/shared";
import type { Database } from "./ports.ts";
import { DAY, HOUR, isoAfter, localNow } from "./time.ts";

const STALE_AFTER = 2 * HOUR;
/** Chamada antiga que só agora apareceu na coleta não é novidade. */
const NEWS_WINDOW = 14 * DAY;

/** Só um prazo confiável pode ser dado como vencido. Sem hora, vale o dia inteiro. */
export const overdueSql = (calls: string, param: string): string =>
  `(${calls}.deadline_confidence IS 'high' AND ${calls}.deadline_date || ' ' || coalesce(${calls}.deadline_time, '23:59') < ${param})`;

/** Documento que sumiu ou ficou ilegível não apaga o prazo já conhecido. */
const KEEP_DEADLINE = "((excluded.collected ->> 'deadline') IS NULL OR (collected -> 'deadline') IS (excluded.collected -> 'deadline'))";

const utc = (date: string | null) => date && new Date(date).toISOString();

export async function saveReport(db: Database, report: CollectorReport, now: Date): Promise<ReportResponse> {
  const nowIso = now.toISOString();
  // Relógio adiantado no coletor não pode deixar a fonte "em dia" no futuro.
  const checkedAt = new Date(Math.min(Date.parse(report.checkedAt), now.getTime())).toISOString();
  const ensureSource = db
    .prepare("INSERT INTO sources (university_id) VALUES (?1) ON CONFLICT DO NOTHING")
    .bind(report.universityId);

  if (report.status === "error") {
    await db.batch([
      ensureSource,
      db
        .prepare(
          `UPDATE sources SET last_checked_at = ?2, last_status = 'error', last_error = ?3
           WHERE university_id = ?1 AND ?2 >= coalesce(last_checked_at, '')`,
        )
        .bind(report.universityId, checkedAt, report.error),
    ]);
    return { accepted: true, newCalls: 0, baseline: false };
  }

  const reportId = crypto.randomUUID();
  const newsSince = isoAfter(now, -NEWS_WINDOW);
  const calls = report.calls.map((call) => ({ ...call, publishedAt: utc(call.publishedAt) }));
  const alertable = `c.report_id = ?1 AND c.is_baseline = 0 AND NOT ${overdueSql("c", "?2")}
    AND coalesce(c.published_at, ?4) >= ?4`;
  const results = await db.batch<{ baseline?: number; total?: number }>([
    ensureSource,
    db.prepare("SELECT baseline_at IS NULL AS baseline FROM sources WHERE university_id = ?1").bind(report.universityId),
    // Um só comando para até 200 chamadas. Relatório mais antigo que o último sucesso é ignorado.
    db
      .prepare(
        `INSERT INTO calls (id, university_id, external_id, edition, call_number, title, published_at, source_url,
           document_url, document_sha256, deadline_date, deadline_time, deadline_confidence, needs_review,
           collected, report_id, is_baseline, detected_at)
         SELECT ?1 || '-' || (value ->> 'externalId'), ?1, value ->> 'externalId', value ->> 'edition',
           value ->> 'callNumber', value ->> 'title', value ->> 'publishedAt', value ->> 'sourceUrl',
           value ->> 'documentUrl', value ->> 'documentSha256', value ->> '$.deadline.date',
           value ->> '$.deadline.time', value ->> '$.deadline.confidence',
           (value ->> '$.deadline.confidence') IS NOT 'high', value, ?3, s.baseline_at IS NULL, ?4
         FROM json_each(?2) JOIN sources s ON s.university_id = ?1
         WHERE ?5 >= coalesce(s.last_success_at, '')
         ON CONFLICT (id) DO UPDATE SET
           edition = excluded.edition, call_number = excluded.call_number, title = excluded.title,
           published_at = excluded.published_at, source_url = excluded.source_url,
           document_url = excluded.document_url, document_sha256 = excluded.document_sha256,
           deadline_date = iif(${KEEP_DEADLINE}, deadline_date, excluded.deadline_date),
           deadline_time = iif(${KEEP_DEADLINE}, deadline_time, excluded.deadline_time),
           deadline_confidence = iif(${KEEP_DEADLINE}, deadline_confidence, excluded.deadline_confidence),
           needs_review = iif(${KEEP_DEADLINE}, needs_review, 1),
           collected = iif((excluded.collected ->> 'deadline') IS NULL,
             json_set(excluded.collected, '$.deadline', json(collected -> 'deadline')), excluded.collected)
         WHERE collected IS NOT excluded.collected`,
      )
      .bind(report.universityId, JSON.stringify(calls), reportId, nowIso, checkedAt),
    db
      .prepare(
        `INSERT OR IGNORE INTO messages (id, person_id, kind, next_attempt_at, created_at)
         SELECT lower(hex(randomblob(16))), p.id, 'alert', ?3, ?3
         FROM calls c
         JOIN interests i ON i.university_id = c.university_id
         JOIN persons p ON p.id = i.person_id AND p.status = 'active'
         WHERE ${alertable}
         GROUP BY p.id`,
      )
      .bind(reportId, localNow(now), nowIso, newsSince),
    db
      .prepare(
        `INSERT OR IGNORE INTO deliveries (person_id, call_id, message_id)
         SELECT p.id, c.id, m.id
         FROM calls c
         JOIN interests i ON i.university_id = c.university_id
         JOIN persons p ON p.id = i.person_id AND p.status = 'active'
         JOIN messages m ON m.person_id = p.id AND m.kind = 'alert' AND m.status = 'queued' AND m.snapshot IS NULL
         WHERE ${alertable}`,
      )
      .bind(reportId, localNow(now), nowIso, newsSince),
    db
      .prepare(
        `UPDATE sources SET
           baseline_at = coalesce(baseline_at, ?3),
           last_success_at = max(coalesce(last_success_at, ''), ?2),
           last_status = iif(?2 >= coalesce(last_checked_at, ''), 'ok', last_status),
           last_error = iif(?2 >= coalesce(last_checked_at, ''), NULL, last_error),
           last_checked_at = max(coalesce(last_checked_at, ''), ?2)
         WHERE university_id = ?1`,
      )
      .bind(report.universityId, checkedAt, nowIso),
    db.prepare("SELECT count(*) AS total FROM calls WHERE report_id = ?1").bind(reportId),
  ]);
  return { accepted: true, newCalls: results[6]!.results[0]!.total!, baseline: results[1]!.results[0]!.baseline === 1 };
}

interface CallRow {
  id: string;
  university_id: UniversityId;
  external_id: string;
  edition: number;
  call_number: number | null;
  title: string;
  published_at: string | null;
  source_url: string;
  document_url: string | null;
  deadline_date: string | null;
  deadline_time: string | null;
  deadline_confidence: "high" | "low" | null;
  detected_at: string;
}

const toPublicCall = (row: CallRow): PublicCall => ({
  id: row.id,
  universityId: row.university_id,
  externalId: row.external_id,
  edition: row.edition,
  callNumber: row.call_number,
  title: row.title,
  publishedAt: row.published_at,
  deadline:
    row.deadline_date && row.deadline_confidence
      ? { date: row.deadline_date, time: row.deadline_time, confidence: row.deadline_confidence }
      : null,
  sourceUrl: row.source_url,
  documentUrl: row.document_url,
  detectedAt: row.detected_at,
});

export async function listCalls(db: Database, university: UniversityId | undefined): Promise<PublicCall[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM calls WHERE ?1 IS NULL OR university_id = ?1
       ORDER BY coalesce(published_at, deadline_date, detected_at) DESC, id DESC LIMIT 100`,
    )
    .bind(university ?? null)
    .all<CallRow>();
  return results.map(toPublicCall);
}

export async function listReviews(db: Database): Promise<PublicCall[]> {
  const { results } = await db
    .prepare("SELECT * FROM calls WHERE needs_review = 1 ORDER BY detected_at DESC, id DESC LIMIT 100")
    .all<CallRow>();
  return results.map(toPublicCall);
}

export async function reviewDeadline(db: Database, id: string, deadline: Deadline | null): Promise<PublicCall | null> {
  const row = await db
    .prepare(
      `UPDATE calls SET deadline_date = ?2, deadline_time = ?3, deadline_confidence = ?4, needs_review = ?5
       WHERE id = ?1 RETURNING *`,
    )
    .bind(id, deadline?.date ?? null, deadline?.time ?? null, deadline?.confidence ?? null, deadline?.confidence === "low" ? 1 : 0)
    .first<CallRow>();
  return row && toPublicCall(row);
}

export async function listUniversities(db: Database, now: Date): Promise<UniversityStatus[]> {
  const { results } = await db
    .prepare("SELECT university_id, last_success_at, last_status FROM sources")
    .all<{ university_id: string; last_success_at: string | null; last_status: "ok" | "error" | null }>();
  const sources = new Map(results.map((row) => [row.university_id, row]));
  return UNIVERSITIES.map((university) => {
    const source = sources.get(university.id);
    const lastSuccessAt = source?.last_success_at ?? null;
    let health: UniversityStatus["health"] = source?.last_status ?? "never";
    if (lastSuccessAt && now.getTime() - Date.parse(lastSuccessAt) > STALE_AFTER) health = "stale";
    return { ...university, lastSuccessAt, health };
  });
}

/** Uma falha isolada não conta: importa se houve sucesso nas últimas 2 h em todas as fontes. */
export async function sourcesUpToDate(db: Database, now: Date): Promise<boolean> {
  const universities = await listUniversities(db, now);
  return universities.every((u) => u.lastSuccessAt !== null && u.health !== "stale");
}
