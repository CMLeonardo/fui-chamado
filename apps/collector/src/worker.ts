import { parentPort, workerData } from "node:worker_threads";
import type { UniversityId } from "@fui-chamado/shared";
import type { Collected } from "./adapters/common.ts";
import { adapters } from "./adapters/index.ts";
import { safeMessage } from "./errors.ts";
import { HttpClient } from "./http.ts";

export interface WorkerInput {
  universityId: UniversityId;
  limit: number;
}
export type WorkerOutput = { ok: true; collected: Collected } | { ok: false; error: string };

const { universityId, limit } = workerData as WorkerInput;
const adapter = adapters[universityId];
let output: WorkerOutput;
try {
  const http = new HttpClient({ allowedHosts: adapter.hosts });
  output = { ok: true, collected: await adapter.collect({ http, now: new Date(), limit }) };
} catch (error) {
  output = { ok: false, error: safeMessage(error) };
}
parentPort!.postMessage(output);
