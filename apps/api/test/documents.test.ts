import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { diskPutPdf } from "../src/disk.ts";
import { setup } from "./helpers.ts";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "fui-chamado-"))));
afterEach(() => rm(dir, { recursive: true, force: true }));

it("grava só quando o hash confere", async () => {
  const { app } = setup({}, { putPdf: diskPutPdf(dir) });
  const pdf = "%PDF-1.7 teste";
  const sha = createHash("sha256").update(pdf).digest("hex");
  const put = (hash: string, headers: Record<string, string> = {}) =>
    app.request(`/internal/documents/${hash}`, {
      method: "PUT",
      headers: { Authorization: "Bearer coletor", "Content-Type": "application/pdf", "Content-Length": String(pdf.length), ...headers },
      body: pdf,
    });

  expect((await put("0".repeat(64))).status).toBe(400);
  expect(await readdir(dir)).toEqual([]);
  expect((await put(sha)).status).toBe(204);
  expect((await put(sha)).status).toBe(204);
  expect(await readdir(dir)).toEqual([`${sha}.pdf`]);
  expect(await readFile(join(dir, `${sha}.pdf`), "utf8")).toBe(pdf);

  expect((await put(sha, { "Content-Length": String(21 * 1024 * 1024) })).status).toBe(413);
  expect((await put(sha, { "Content-Type": "text/html" })).status).toBe(400);
  expect((await put(sha, { Authorization: "Bearer x" })).status).toBe(401);
  expect((await put("..%2Fx")).status).toBe(400);
});
