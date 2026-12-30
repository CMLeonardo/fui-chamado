import { confirmResponseSchema, subscriptionSchema } from "@fui-chamado/shared";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { cleanup } from "../src/maintenance.ts";
import { DAY, HOUR, MINUTE } from "../src/time.ts";
import { createToken } from "../src/tokens.ts";
import { baseEnv, call, linkToken, setup } from "./helpers.ts";

describe("cadastro", () => {
  it("confirma, consulta, altera e apaga", async () => {
    const t = setup();
    expect((await t.signup(" Maria@Exemplo.com ", ["ufmg", "ufg"])).status).toBe(202);
    await t.drain();
    expect(t.sent[0]).toMatchObject({ to: "maria@exemplo.com" });
    expect(t.sent[0]!.text).toContain("https://exemplo.test/confirmar#token=");
    expect(t.sent[0]!.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");

    const token = linkToken(t.sent[0]!);
    const confirmed = confirmResponseSchema.parse(await (await t.request("POST", "/api/subscriptions/confirm", { token })).json());
    expect(confirmed.state).toBe("active");
    const again = await t.request("POST", "/api/subscriptions/confirm", { token });
    expect(await again.json()).toEqual(confirmed);

    const me = await t.request("GET", "/api/subscriptions/me", undefined, confirmed.manageToken);
    expect(subscriptionSchema.parse(await me.json())).toEqual({ emailMasked: "ma***@exemplo.com", universityIds: ["ufg", "ufmg"] });
    const put = await t.request("PUT", "/api/subscriptions/me", { universityIds: ["unilab"] }, confirmed.manageToken);
    expect(await put.json()).toMatchObject({ universityIds: ["unilab"] });

    expect((await t.request("DELETE", "/api/subscriptions/me", undefined, confirmed.manageToken)).status).toBe(204);
    expect((await t.request("GET", "/api/subscriptions/me", undefined, confirmed.manageToken)).status).toBe(401);
    expect((await t.request("POST", "/api/subscriptions/confirm", { token })).status).toBe(401);
    expect(await t.rows("SELECT * FROM persons")).toEqual([]);
    expect(await t.rows("SELECT * FROM interests")).toEqual([]);
  });

  it("recadastro de quem confirmou (ativo ou na espera) não altera nada e só envia o link de gestão", async () => {
    const t = setup({ ACTIVE_SUBSCRIBERS_LIMIT: "1" });
    const people = {
      "ativa@exemplo.com": await t.subscribe("ativa@exemplo.com"),
      "espera@exemplo.com": await t.subscribe("espera@exemplo.com"),
    };
    expect(Object.values(people).map((p) => p.state)).toEqual(["active", "waitlist"]);
    t.advance(HOUR);
    const fresh = await t.signup("nova@exemplo.com", ["ufg"]);
    const expected = [fresh.status, await fresh.text()];
    for (const [email, { manageToken }] of Object.entries(people)) {
      for (let i = 0; i < 5; i++) {
        const response = await t.signup(email, ["ufg"]);
        expect([response.status, await response.text()]).toEqual(expected);
        await t.drain();
      }
      const received = t.sent.filter((e) => e.to === email);
      expect(received).toHaveLength(1);
      expect(received[0]!.text).toContain(`/gerenciar#token=${manageToken}`);
      const me = await t.request("GET", "/api/subscriptions/me", undefined, manageToken);
      expect(await me.json()).toMatchObject({ universityIds: ["ufmg"] });
    }
  });

  it("links de gestão entram na cota de 20 das confirmações", async () => {
    const t = setup();
    await t.subscribe("a@exemplo.com");
    for (let i = 0; i < 19; i++) await t.signup(`n${i}@exemplo.com`);
    expect(await t.drain()).toBe(19);
    t.advance(HOUR);
    await t.signup("a@exemplo.com");
    expect(await t.drain()).toBe(0);
    t.advance(DAY);
    expect(await t.drain()).toBe(1);
  });

  it("não bombardeia um e-mail com confirmações", async () => {
    const t = setup();
    for (let i = 0; i < 40; i++) {
      t.state.ip = `203.0.113.${i}`;
      expect((await t.signup("a@exemplo.com")).status).toBe(202);
      await t.drain();
      t.advance(15 * MINUTE);
    }
    expect(t.sent).toHaveLength(3);
  });

  it("limita por IP sem guardar o IP, e exige Turnstile", async () => {
    const t = setup();
    expect((await t.signup("a@exemplo.com", ["ufmg"], "ruim")).status).toBe(403);
    for (let i = 0; i < 19; i++) expect((await t.signup(`p${i}@exemplo.com`)).status).toBe(202);
    expect((await t.signup("x@exemplo.com")).status).toBe(429);
    expect(JSON.stringify(await t.rows("SELECT * FROM rate_limits"))).not.toContain("203.0.113");
    t.advance(HOUR);
    expect((await t.signup("x@exemplo.com")).status).toBe(202);
  });

  it("recusa entrada inválida no formato do contrato", async () => {
    const t = setup();
    const response = await t.request("POST", "/api/subscriptions", { email: "x", universityIds: ["usp"], turnstileToken: "" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "invalid_request" } });
    expect((await t.app.request("/api/subscriptions", { method: "POST", body: "{" })).status).toBe(400);
    expect((await t.app.request("/api/subscriptions", { method: "POST", body: "x".repeat(20_000) })).status).toBe(413);
  });
});

describe("tokens", () => {
  it("recusa adulterado, vencido, de outro propósito e de versão antiga", async () => {
    const t = setup();
    await t.signup("a@exemplo.com");
    await t.drain();
    const token = linkToken(t.sent[0]!);
    const confirm = async (value: string) => (await t.request("POST", "/api/subscriptions/confirm", { token: value })).status;
    const [id, version, expires, signature] = token.split(".") as [string, string, string, string];

    expect(await confirm(`${id}.${version}.${Number(expires) + 9999}.${signature}`)).toBe(401);
    expect(await confirm(`${id}.${version}.${expires}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`)).toBe(401);
    expect(await confirm("lixo")).toBe(401);
    const claims = { personId: id, version: 1 };
    expect(await confirm(await createToken("segredo", "manage", claims))).toBe(401);
    expect(await confirm(await createToken("outro", "confirm", claims, Number(expires)))).toBe(401);
    t.advance(2 * DAY + 1000);
    expect(await confirm(token)).toBe(401);
    t.advance(-2 * DAY);
    expect(await confirm(token)).toBe(200);

    const manage = await createToken("segredo", "manage", claims);
    const unsubscribe = await createToken("segredo", "unsubscribe", claims);
    expect((await t.request("GET", "/api/subscriptions/me", undefined, unsubscribe)).status).toBe(401);
    expect((await t.request("GET", "/api/subscriptions/me", undefined, manage)).status).toBe(200);
    await t.db.prepare("UPDATE persons SET token_version = 2").run();
    expect((await t.request("GET", "/api/subscriptions/me", undefined, manage)).status).toBe(401);
    expect((await t.request("POST", `/api/unsubscribe?token=${unsubscribe}`)).status).toBe(200);
    expect(await t.rows("SELECT id FROM persons")).toHaveLength(1);
  });

  it("descadastra em um clique, e GET não altera nada", async () => {
    const t = setup();
    await t.subscribe("a@exemplo.com");
    await t.report([]);
    await t.report([call(1)]);
    await t.drain();
    const url = t.sent[0]!.headers["List-Unsubscribe"]!.slice(1, -1).replace("https://exemplo.test", "");
    expect((await t.app.request(url)).status).toBe(200);
    expect(await t.rows("SELECT * FROM persons")).toHaveLength(1);
    const post = () => t.app.request(url, { method: "POST", body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }) });
    expect((await post()).status).toBe(200);
    expect(await t.rows("SELECT * FROM persons")).toHaveLength(0);
    expect((await post()).status).toBe(200);
    expect((await t.request("POST", "/api/unsubscribe?token=x")).status).toBe(401);
  });
});

describe("lista de espera e limpeza", () => {
  it("promove o primeiro da espera quando abre vaga", async () => {
    const t = setup({ ACTIVE_SUBSCRIBERS_LIMIT: "1" });
    const first = await t.subscribe("a@exemplo.com");
    const second = await t.subscribe("b@exemplo.com");
    t.advance(1000);
    const third = await t.subscribe("c@exemplo.com");
    expect([first.state, second.state, third.state]).toEqual(["active", "waitlist", "waitlist"]);

    await t.report([]);
    await t.report([call(1)]);
    await t.request("DELETE", "/api/subscriptions/me", undefined, first.manageToken);
    expect(await t.rows("SELECT email, status FROM persons ORDER BY email")).toEqual([
      { email: "b@exemplo.com", status: "active" },
      { email: "c@exemplo.com", status: "waitlist" },
    ]);
    await t.drain();
    expect(t.sent.map((e) => [e.to, e.subject])).toEqual([["b@exemplo.com", "Seus avisos do Fui Chamado? estão ativos"]]);
    await cleanup(t.deps);
    expect(await t.drain()).toBe(0);
  });

  it("apaga só pendentes com link vencido", async () => {
    const t = setup();
    await t.subscribe("ativa@exemplo.com");
    await t.signup("pendente@exemplo.com");
    t.advance(3 * DAY);
    await cleanup(t.deps);
    expect(await t.rows("SELECT * FROM persons")).toHaveLength(2);
    await t.drain();
    t.advance(DAY);
    await cleanup(t.deps);
    expect(await t.rows("SELECT * FROM persons")).toHaveLength(2);
    t.advance(DAY + HOUR);
    await cleanup(t.deps);
    expect(await t.rows("SELECT email FROM persons")).toEqual([{ email: "ativa@exemplo.com" }]);
  });
});

it("falha ao iniciar sem segredos", () => {
  expect(() => loadConfig({ ...baseEnv, TOKEN_SECRET: "" })).toThrow("TOKEN_SECRET");
  expect(() => loadConfig({ ...baseEnv, COLLECTOR_TOKEN: undefined })).toThrow("COLLECTOR_TOKEN");
  expect(() => loadConfig({ ...baseEnv, EMAIL_PROVIDER: "resend" })).toThrow("RESEND_API_KEY");
  expect(() => loadConfig({ ...baseEnv, ENVIRONMENT: "demo" })).toThrow("TURNSTILE_SECRET");
});
