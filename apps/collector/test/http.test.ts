import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ApiClient } from "../src/api.ts";
import { HttpClient, type HttpOptions } from "../src/http.ts";
import { runIsolated } from "../src/isolate.ts";

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

async function serve(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const client = (options: Partial<HttpOptions> = {}) =>
  new HttpClient({ allowedHosts: ["127.0.0.1"], forceHttps: false, minDelayMs: 5, timeoutMs: 1000, ...options });

/** Responde ao robots.txt com 404 e ao resto com o handler. */
const site = (handler: RequestListener): RequestListener => (req, res) =>
  req.url === "/robots.txt" ? res.writeHead(404).end() : handler(req, res);
const html: Parameters<typeof site>[0] = (_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<p>olá</p>");

describe("cliente HTTP", () => {
  it("baixa a página, identifica-se e segue redirecionamento interno", async () => {
    let agent: string | undefined;
    const base = await serve(site((req, res) => {
      agent = req.headers["user-agent"];
      if (req.url === "/a") return res.writeHead(302, { location: "/b" }).end();
      return html(req, res);
    }));
    expect(await client().getHtml(`${base}/a`)).toEqual({ url: `${base}/b`, html: "<p>olá</p>" });
    expect(agent).toMatch(/^FuiChamadoBot/);
  });

  it("recusa redirecionamento externo sem tocar no destino", async () => {
    let hits = 0;
    const outside = (await serve((_req, res) => { hits++; res.end(); })).replace("127.0.0.1", "localhost");
    const base = await serve(site((_req, res) => res.writeHead(302, { location: `${outside}/x` }).end()));
    await expect(client().getHtml(base)).rejects.toThrow(/fora do domínio/);
    expect(hits).toBe(0);
  });

  it("não confunde sufixo de domínio", async () => {
    const http = new HttpClient({ allowedHosts: ["ufmg.br"] });
    await expect(http.getHtml("https://falsoufmg.br/")).rejects.toThrow(/fora do domínio/);
    await expect(http.getHtml("https://ufmg.br.exemplo.com/")).rejects.toThrow(/fora do domínio/);
  });

  it("aplica os limites de tamanho, com e sem content-length", async () => {
    const big = "x".repeat(2000);
    const base = await serve(site((req, res) => {
      res.writeHead(200, { "content-type": "text/html", ...(req.url === "/len" ? { "content-length": "2000" } : {}) });
      res.write(big.slice(0, 1000));
      res.end(big.slice(1000));
    }));
    const http = client({ maxHtmlBytes: 1500, maxPdfBytes: 1500 });
    await expect(http.getHtml(`${base}/len`)).rejects.toThrow(/limite de tamanho/);
    await expect(http.getHtml(`${base}/stream`)).rejects.toThrow(/limite de tamanho/);
    await expect(http.getPdf(`${base}/stream`)).rejects.toThrow(/limite de tamanho/);
  });

  it("confere o tipo do conteúdo", async () => {
    const base = await serve(site(html));
    await expect(client().getPdf(base)).rejects.toThrow(/não é PDF/);
  });

  it("repete em 503, desiste após o limite e não repete 404", async () => {
    const hits: Record<string, number> = {};
    const base = await serve(site((req, res) => {
      const n = (hits[req.url!] = (hits[req.url!] ?? 0) + 1);
      if (req.url === "/volta" && n === 2) return html(req, res);
      return res.writeHead(req.url === "/404" ? 404 : 503).end();
    }));
    await expect(client().getHtml(`${base}/volta`)).resolves.toBeDefined();
    await expect(client().getHtml(`${base}/503`)).rejects.toMatchObject({ permanent: false });
    await expect(client().getHtml(`${base}/404`)).rejects.toMatchObject({ permanent: true });
    expect(hits).toEqual({ "/volta": 2, "/503": 3, "/404": 1 });
  });

  it("tem tempo máximo", async () => {
    const base = await serve(site(() => {}));
    await expect(client({ timeoutMs: 100, retries: 0 }).getHtml(base)).rejects.toThrow(/falha de rede/);
  });

  it("espera entre acessos ao mesmo site", async () => {
    const base = await serve(site(html));
    const http = client({ minDelayMs: 120 });
    const start = Date.now();
    await Promise.all([http.getHtml(`${base}/1`), http.getHtml(`${base}/2`)]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(230); // robots.txt + 2 páginas = 2 intervalos
  });

  it("obedece ao robots.txt e não acessa se ele estiver indisponível", async () => {
    const seen: string[] = [];
    const blocked = await serve((req, res) => {
      seen.push(req.url!);
      return req.url === "/robots.txt" ? res.end("User-agent: *\nDisallow: /fechado") : html(req, res);
    });
    await expect(client().getHtml(`${blocked}/fechado/x`)).rejects.toThrow(/robots\.txt não permite/);
    expect(seen).toEqual(["/robots.txt"]);
    const down = await serve((_req, res) => res.writeHead(503).end());
    await expect(client().getHtml(down)).rejects.toThrow(/503 em 127\.0\.0\.1\/robots\.txt/);
  });
});

describe("isolamento", () => {
  const script = (code: string) => new URL(`data:text/javascript,${encodeURIComponent(code)}`);

  it("encerra uma thread presa em laço síncrono", async () => {
    const result = await runIsolated(script("while (true) {}"), null, 300);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("tempo máximo") });
  });

  it("não repassa a mensagem de uma falha interna", async () => {
    const result = await runIsolated(script("throw new Error('segredo')"), null, 5000);
    expect(result).toEqual({ ok: false, error: "a coleta foi interrompida por falha interna" });
  });
});

describe("cliente da API", () => {
  it("envia documento e relatório com o token", async () => {
    const seen: string[] = [];
    const base = await serve((req, res) => {
      seen.push(`${req.method} ${req.url} ${req.headers.authorization} ${req.headers["content-type"]}`);
      req.resume().on("end", () =>
        req.method === "PUT"
          ? res.writeHead(204).end()
          : res.end(JSON.stringify({ accepted: true, newCalls: 0, baseline: true })),
      );
    });
    const api = new ApiClient(`${base}/`, "t");
    await api.putDocument({ sha256: "ab", bytes: new Uint8Array([1]) });
    const report = { status: "error", runId: "r", universityId: "ufmg", checkedAt: "2026-09-05T12:00:00Z", error: "x" } as const;
    expect((await api.postReport(report)).baseline).toBe(true);
    expect(seen).toEqual([
      "PUT /internal/documents/ab Bearer t application/pdf",
      "POST /internal/reports Bearer t application/json",
    ]);
  });

  it("falha com status claro e sem token na mensagem", async () => {
    const base = await serve((_req, res) => res.writeHead(401).end());
    await expect(new ApiClient(base, "segredo").putDocument({ sha256: "ab", bytes: new Uint8Array() })).rejects.toThrow(
      /^PUT \/internal\/documents: HTTP 401$/,
    );
  });
});
