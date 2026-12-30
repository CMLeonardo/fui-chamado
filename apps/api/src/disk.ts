import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { PutPdf } from "./ports.ts";

/** Grava em arquivo temporário e só renomeia se o hash conferir. */
export function diskPutPdf(dir: string): PutPdf {
  return async (sha256, body) => {
    await mkdir(dir, { recursive: true });
    const temporary = join(dir, `${randomUUID()}.tmp`);
    const hash = createHash("sha256");
    try {
      await pipeline(
        body,
        async function* (chunks: AsyncIterable<Uint8Array>) {
          for await (const chunk of chunks) {
            hash.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(temporary),
      );
      if (hash.digest("hex") !== sha256) return false;
      await rename(temporary, join(dir, `${sha256}.pdf`));
      return true;
    } finally {
      await rm(temporary, { force: true });
    }
  };
}

/** Mesmo prazo de retenção do R2: os PDFs contêm nomes de candidatos. */
export async function deleteOldPdfs(dir: string, before: Date): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const name of await readdir(dir)) {
    if (!/\.(pdf|tmp)$/.test(name)) continue;
    const path = join(dir, name);
    if ((await stat(path)).mtime < before) await rm(path, { force: true });
  }
}
