import { createApp, isApiPath } from "./app.ts";
import { sourcesUpToDate } from "./calls.ts";
import { loadConfig } from "./config.ts";
import { createEmailSender } from "./email-providers.ts";
import { cleanup, exportBackup } from "./maintenance.ts";
import type { Deps, PutPdf } from "./ports.ts";
import { hasLostAlerts, processQueue } from "./queue.ts";
import { createTurnstileVerifier } from "./turnstile.ts";

interface Env {
  DB: D1Database;
  DOCUMENTS: R2Bucket;
  ASSETS: Fetcher;
  GITHUB_DISPATCH_TOKEN?: string;
  GITHUB_REPOSITORY?: string;
  HEALTHCHECK_URL?: string;
}

/**
 * Cada envio usa 3 operações (reservar, enviar, gravar). O plano grátis dá 50 por execução,
 * o que cobre 12 envios com folga; a cada 5 minutos, os 100 do dia saem em cerca de 45 minutos.
 */
const QUEUE_BATCH = { max: 12, pauseMs: 600 };

/** O próprio R2 confere o SHA-256: não gasta CPU nem memória do Worker. */
const putPdf =
  (bucket: R2Bucket): PutPdf =>
  async (sha256, body) => {
    try {
      await bucket.put(`documents/${sha256}.pdf`, body as Parameters<R2Bucket["put"]>[1], {
        sha256,
        httpMetadata: { contentType: "application/pdf" },
      });
      return true;
    } catch (error) {
      if (error instanceof Error && /checksum|10037/i.test(error.message)) return false;
      throw error;
    }
  };

function build(env: Env) {
  const config = loadConfig(env);
  const deps: Deps = {
    config,
    db: env.DB,
    putPdf: putPdf(env.DOCUMENTS),
    sendEmail: createEmailSender(config),
    verifyTurnstile: createTurnstileVerifier(config),
    now: () => new Date(),
  };
  return { deps, app: createApp(deps, (c) => c.req.header("CF-Connecting-IP") ?? "") };
}
let built: ReturnType<typeof build> | undefined;

async function dispatchCollector(env: Env): Promise<void> {
  if (!env.GITHUB_DISPATCH_TOKEN || !env.GITHUB_REPOSITORY) throw new Error("Faltam GITHUB_DISPATCH_TOKEN ou GITHUB_REPOSITORY");
  const response = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/workflows/collect.yml/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "fui-chamado",
    },
    body: JSON.stringify({ ref: "main" }),
    signal: AbortSignal.timeout(15_000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`GitHub respondeu ${response.status} ao disparar a coleta`);
}

export default {
  async fetch(request, env) {
    if (!isApiPath(new URL(request.url).pathname)) return env.ASSETS.fetch(request);
    built ??= build(env);
    return built.app.fetch(request);
  },

  async scheduled(controller, env) {
    const { deps } = (built ??= build(env));
    switch (controller.cron) {
      case "*/30 * * * *":
        await dispatchCollector(env);
        break;
      case "*/5 * * * *":
        await processQueue(deps, QUEUE_BATCH);
        // Sem ping, o verificador externo avisa que a coleta parou ou que um alerta se perdeu.
        if (env.HEALTHCHECK_URL && (await sourcesUpToDate(deps.db, deps.now())) && !(await hasLostAlerts(deps.db, deps.now()))) {
          await fetch(env.HEALTHCHECK_URL, { signal: AbortSignal.timeout(10_000) });
        }
        break;
      case "15 6 * * *": {
        // Limpa antes, para o backup não guardar cadastros vencidos.
        await cleanup(deps);
        const now = deps.now();
        await env.DOCUMENTS.put(`backups/${now.toISOString().slice(0, 10)}.json`, await exportBackup(deps.db, now), {
          httpMetadata: { contentType: "application/json" },
        });
        break;
      }
      default:
        throw new Error(`Cron desconhecido: ${controller.cron}`);
    }
  },
} satisfies ExportedHandler<Env>;
