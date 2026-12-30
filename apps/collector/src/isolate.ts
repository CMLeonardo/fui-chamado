import { Worker } from "node:worker_threads";
import type { WorkerOutput } from "./worker.ts";

/**
 * Roda uma universidade em thread própria. HTML malicioso pode travar o parse5 em um laço síncrono que nenhum
 * temporizador interrompe por dentro; terminate() encerra a thread sem afetar as outras.
 */
export function runIsolated(script: URL, workerData: unknown, timeoutMs: number): Promise<WorkerOutput> {
  return new Promise((resolve) => {
    // Saídas da biblioteca de PDF não vão para o log, que é público.
    const worker = new Worker(script, {
      workerData,
      stdout: true,
      stderr: true,
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    const finish = (output: WorkerOutput) => {
      clearTimeout(timer);
      resolve(output);
      void worker.terminate();
    };
    const timer = setTimeout(
      () => finish({ ok: false, error: `tempo máximo de ${Math.round(timeoutMs / 1000)} s excedido` }),
      timeoutMs,
    );
    worker.stdout.resume();
    worker.stderr.resume();
    worker.once("message", finish);
    worker.once("error", () => finish({ ok: false, error: "a coleta foi interrompida por falha interna" }));
    worker.once("exit", () => finish({ ok: false, error: "a coleta terminou sem resultado" }));
  });
}
