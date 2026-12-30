import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { type CollectorReport, collectorReportSchema, UNIVERSITIES, type UniversityId } from "@fui-chamado/shared";
import { ApiClient } from "./api.ts";
import { safeMessage } from "./errors.ts";
import { runIsolated } from "./isolate.ts";
import type { CollectedDocument } from "./pdf.ts";
import type { WorkerInput } from "./worker.ts";

const RECENT_CALLS = 4;
const USAGE = `Uso: node src/main.ts [--only ufmg,ufg] [--dry-run] [--all]
  --only     universidades, separadas por vírgula (padrão: todas)
  --dry-run  imprime os relatórios em JSON, sem enviar nada à API
  --all      informa todas as chamadas da edição, não só as ${RECENT_CALLS} mais recentes`;
/** A UFMG completa leva uns 5 min, por causa do intervalo entre acessos. */
const TIMEOUT_MS = { recent: 5 * 60_000, all: 12 * 60_000 };

interface Options {
  ids: UniversityId[];
  dryRun: boolean;
  all: boolean;
}

function readOptions(): Options {
  const { values } = parseArgs({
    options: { only: { type: "string" }, "dry-run": { type: "boolean" }, all: { type: "boolean" } },
  });
  const known = UNIVERSITIES.map((u) => u.id);
  const ids = values.only === undefined ? known : values.only.split(",").map((id) => id.trim() as UniversityId);
  if (ids.some((id) => !known.includes(id))) throw new Error("universidade desconhecida");
  return { ids: [...new Set(ids)], dryRun: values["dry-run"] ?? false, all: values.all ?? false };
}

async function collect(universityId: UniversityId, runId: string, all: boolean) {
  const input: WorkerInput = { universityId, limit: all ? 200 : RECENT_CALLS };
  const output = await runIsolated(new URL("./worker.ts", import.meta.url), input, all ? TIMEOUT_MS.all : TIMEOUT_MS.recent);
  const base = { runId, universityId, checkedAt: new Date().toISOString() };
  const failed = (error: string) => ({ report: { ...base, status: "error", error } as CollectorReport, documents: [] });
  if (!output.ok) return failed(output.error);

  const { calls, documents } = output.collected;
  const parsed = collectorReportSchema.safeParse({ ...base, status: "ok", calls });
  const unique = new Set(calls.map((c) => c.externalId)).size === calls.length;
  return parsed.success && unique
    ? { report: parsed.data, documents }
    : failed("dados coletados fora do contrato");
}

async function send(api: ApiClient, report: CollectorReport, documents: CollectedDocument[]): Promise<boolean> {
  let ok = true;
  // Documento que não sobe não impede o aviso da chamada, mas a execução termina como falha.
  for (const document of documents) {
    try {
      await api.putDocument(document);
    } catch (error) {
      console.error(`${report.universityId}: documento não enviado: ${safeMessage(error)}`);
      ok = false;
    }
  }
  try {
    const { newCalls, baseline } = await api.postReport(report);
    console.error(`${report.universityId}: enviado, ${newCalls} chamada(s) nova(s)${baseline ? ", linha de base" : ""}`);
  } catch (error) {
    console.error(`${report.universityId}: relatório não enviado: ${safeMessage(error)}`);
    ok = false;
  }
  return ok;
}

async function main(): Promise<number> {
  let options: Options;
  try {
    options = readOptions();
  } catch {
    console.error(USAGE);
    return 2;
  }
  const token = process.env.COLLECTOR_TOKEN;
  if (!options.dryRun && !token) {
    console.error("Defina COLLECTOR_TOKEN ou use --dry-run.");
    return 2;
  }
  const api = options.dryRun ? null : new ApiClient(process.env.API_BASE_URL || "http://localhost:8787", token!);
  const runId = randomUUID();

  // Em paralelo: cada universidade tem seu próprio site e sua própria thread.
  const results = await Promise.all(
    options.ids.map(async (id) => {
      const { report, documents } = await collect(id, runId, options.all);
      console.error(report.status === "ok" ? `${id}: ok, ${report.calls.length} chamada(s)` : `${id}: erro: ${report.error}`);
      const sent = api ? await send(api, report, documents) : true;
      return { report, ok: sent && report.status === "ok" };
    }),
  );
  if (options.dryRun) console.log(JSON.stringify(results.map((r) => r.report), null, 2));
  return results.every((r) => r.ok) ? 0 : 1;
}

process.exitCode = await main();
