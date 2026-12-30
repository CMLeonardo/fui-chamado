import { serve } from "@hono/node-server";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createSite } from "../src/site.ts";

const dir = mkdtempSync(join(tmpdir(), "fui-chamado-site-"));
const root = join(dir, "dist");
let server: ReturnType<typeof serve>;

beforeAll(async () => {
  mkdirSync(join(root, "chamadas"), { recursive: true });
  mkdirSync(join(root, "_astro"));
  writeFileSync(join(dir, "segredo.txt"), "SEGREDO");
  writeFileSync(join(root, "index.html"), "inicio");
  writeFileSync(join(root, "chamadas/index.html"), "chamadas");
  writeFileSync(join(root, "404.html"), "perdida");
  writeFileSync(join(root, "_astro/a.js"), "1");
  writeFileSync(
    join(root, "_headers"),
    "/*\n  Content-Security-Policy: default-src 'none'; img-src https://x.test\n  X-Frame-Options: DENY\n\n/_astro/*\n  Cache-Control: immutable\n\n/chamadas*\n  X-Robots-Tag: noindex\n",
  );
  await new Promise<void>((ready) => (server = serve({ fetch: createSite(root).fetch, port: 0, hostname: "127.0.0.1" }, () => ready())));
});
afterAll(async () => {
  await new Promise((done) => server.close(done));
  rmSync(dir, { recursive: true, force: true });
});

/** http.request manda o caminho sem normalizar "..", ao contrário do fetch. */
const get = (path: string) =>
  new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((resolve, reject) => {
    request({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path, agent: false }, (response) => {
      let body = "";
      response.on("data", (chunk) => (body += chunk)).on("end", () => resolve({ status: response.statusCode!, body, headers: response.headers }));
    })
      .on("error", reject)
      .end();
  });

it("serve páginas de diretório com os cabeçalhos do _headers", async () => {
  for (const path of ["/chamadas", "/chamadas/"]) {
    expect(await get(path)).toMatchObject({
      status: 200,
      body: "chamadas",
      headers: { "content-security-policy": "default-src 'none'; img-src https://x.test", "x-frame-options": "DENY", "x-robots-tag": "noindex" },
    });
  }
  const home = await get("/");
  expect(home).toMatchObject({ status: 200, body: "inicio" });
  expect(home.headers).not.toHaveProperty("x-robots-tag");
  expect((await get("/_astro/a.js")).headers["cache-control"]).toBe("immutable");
});

it("devolve 404.html com cabeçalhos e não serve o _headers", async () => {
  for (const path of ["/nada", "/_headers", "/%5Fheaders", "//_headers"]) {
    expect(await get(path)).toMatchObject({ status: 404, body: "perdida", headers: { "x-frame-options": "DENY" } });
  }
});

it("impede sair da pasta do site", async () => {
  for (const path of ["/../segredo.txt", "/%2e%2e/segredo.txt", "/..%2fsegredo.txt", "/..%5csegredo.txt", "/..\\segredo.txt", "/chamadas/../../segredo.txt", "/%252e%252e/segredo.txt"]) {
    const response = await get(path);
    expect(response.body).not.toContain("SEGREDO");
    expect(response.status).toBeGreaterThanOrEqual(400);
  }
});

it("manda conferir páginas a cada visita e guarda só arquivos com hash", async () => {
  expect((await get("/")).headers["cache-control"]).toBe("public, max-age=0, must-revalidate");
  expect((await get("/_astro/a.js")).headers["cache-control"]).toBe("immutable");
});
