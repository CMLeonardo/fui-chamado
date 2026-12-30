import { serve, type HttpBindings } from "@hono/node-server";
import type { Context } from "hono";
import { mkdirSync } from "node:fs";
import { BlockList, isIPv6 } from "node:net";
import { dirname, resolve } from "node:path";
import { createApp, isApiPath } from "./app.ts";
import { loadConfig } from "./config.ts";
import { deleteOldPdfs, diskPutPdf } from "./disk.ts";
import { createEmailSender } from "./email-providers.ts";
import { cleanup } from "./maintenance.ts";
import type { Deps } from "./ports.ts";
import { processQueue } from "./queue.ts";
import { createSite } from "./site.ts";
import { openSqlite } from "./sqlite.ts";
import { DAY, HOUR } from "./time.ts";
import { createTurnstileVerifier } from "./turnstile.ts";

const QUEUE_INTERVAL_MS = 10_000;

const env = process.env;
const config = loadConfig(env);
const databasePath = resolve(env.DATABASE_PATH || "data/fui-chamado.db");
const documentsDir = resolve(env.DOCUMENTS_DIR || "data/documents");
const port = Number(env.PORT || 8787);

mkdirSync(dirname(databasePath), { recursive: true });
const { db, close } = openSqlite(databasePath);
const deps: Deps = {
  config,
  db,
  putPdf: diskPutPdf(documentsDir),
  sendEmail: createEmailSender(config),
  verifyTurnstile: createTurnstileVerifier(config),
  now: () => new Date(),
};

// Só confia em X-Forwarded-For quando quem conecta é um proxy na própria máquina ou rede privada.
const privateNetworks = new BlockList();
privateNetworks.addSubnet("127.0.0.0", 8);
privateNetworks.addSubnet("10.0.0.0", 8);
privateNetworks.addSubnet("172.16.0.0", 12);
privateNetworks.addSubnet("192.168.0.0", 16);
privateNetworks.addAddress("::1", "ipv6");
function clientIp(c: Context): string {
  const remote = ((c.env as HttpBindings).incoming.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
  if (!privateNetworks.check(remote, isIPv6(remote) ? "ipv6" : "ipv4")) return remote;
  return c.req.header("X-Forwarded-For")?.split(",").at(-1)?.trim() || remote;
}

const api = createApp(deps, clientIp);
const site = env.STATIC_DIR ? createSite(resolve(env.STATIC_DIR)) : api;

const server = serve(
  {
    port,
    fetch: (request, bindings) => (isApiPath(new URL(request.url).pathname) ? api : site).fetch(request, bindings),
  },
  (info) => console.log(`API em http://localhost:${info.port}`),
);

let stopping = false;
let timer: NodeJS.Timeout | undefined;
let current: Promise<void> = Promise.resolve();
let nextCleanup = 0;

async function work(): Promise<void> {
  try {
    if (Date.now() >= nextCleanup) {
      await cleanup(deps);
      await deleteOldPdfs(documentsDir, new Date(Date.now() - 30 * DAY));
      nextCleanup = Date.now() + 24 * HOUR;
    }
    // Lotes de 1 para o encerramento não esperar uma fila inteira.
    while (!stopping && (await processQueue(deps, { max: 1, pauseMs: 0 })) > 0);
  } catch (error) {
    console.error(JSON.stringify({ event: "work_failed", message: error instanceof Error ? error.message : "desconhecido" }));
  }
  if (!stopping) timer = setTimeout(run, QUEUE_INTERVAL_MS);
}
function run(): void {
  current = work();
}
run();

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  await Promise.all([new Promise((done) => server.close(done)), current]);
  close();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
