import { callsResponseSchema, publicCallSchema, universitiesResponseSchema } from "@fui-chamado/shared";
import { describe, expect, it } from "vitest";
import { sourcesUpToDate } from "../src/calls.ts";
import type { Email } from "../src/ports.ts";
import { hasLostAlerts } from "../src/queue.ts";
import { DAY, HOUR, MINUTE } from "../src/time.ts";
import { call, setup } from "./helpers.ts";

async function ready() {
  const t = setup();
  await t.subscribe("a@exemplo.com", ["ufmg", "ufg"]);
  await t.report([]);
  await t.report([], "ufg");
  return t;
}

describe("regras de alerta", () => {
  it("a primeira coleta é linha de base e o mesmo externalId alerta uma vez", async () => {
    const t = setup();
    await t.subscribe("a@exemplo.com");
    expect(await t.report([call(1)])).toEqual({ accepted: true, newCalls: 1, baseline: true });
    expect(await t.drain()).toBe(0);
    expect(await t.report([call(1), call(14)])).toEqual({ accepted: true, newCalls: 1, baseline: false });
    expect((await t.report([call(1), call(14)])).newCalls).toBe(0);
    await t.drain();
    await t.report([call(1), call(14, { title: "retificada" })]);
    await t.drain();
    expect(t.sent.map((e) => e.subject)).toEqual(["UFMG publicou a 14ª chamada: confira a lista"]);
    expect(t.sent[0]!.text).toContain("Prazo informado: 05/02/2027, às 18:00");
    expect(t.sent[0]!.text).toContain("Não sabemos se você foi chamado");
  });

  it("relatórios simultâneos não duplicam", async () => {
    const t = await ready();
    const results = await Promise.all([t.report([call(1)]), t.report([call(1)])]);
    expect(results.map((r) => r.newCalls).sort()).toEqual([0, 1]);
    await t.drain();
    expect(t.sent).toHaveLength(1);
  });

  it("erro antes do primeiro sucesso não vira linha de base", async () => {
    const t = setup();
    const body = { status: "error", runId: "r", universityId: "ufmg", checkedAt: t.state.now.toISOString(), error: "HTTP 500" };
    expect((await t.request("POST", "/internal/reports", body, "coletor")).status).toBe(200);
    expect((await t.report([call(1)])).baseline).toBe(true);
  });

  it("vencido não alerta; low e ausente alertam sem afirmar a data", async () => {
    const t = await ready();
    await t.report([
      call(1, { deadline: { date: "2027-02-01", time: "08:59", confidence: "high" } }), // agora são 09:00 em São Paulo
      call(2, { deadline: { date: "2027-02-01", time: null, confidence: "high" } }),
      call(3, { deadline: { date: "2027-01-02", time: "10:00", confidence: "low" } }),
      call(4, { deadline: null }),
    ]);
    await t.drain();
    expect(t.sent).toHaveLength(1);
    const { text, subject } = t.sent[0]!;
    expect(subject).toBe("UFMG publicou 3 chamadas: confira as listas");
    expect(text).not.toContain("1ª chamada");
    expect(text).toContain("Prazo informado: 01/02/2027. Confira o horário");
    expect(text).not.toContain("02/01/2027");
    expect(text.match(/Confira no site oficial/g)).toHaveLength(2);
  });

  it("chamada publicada há mais de 14 dias não gera alerta, mesmo sem prazo", async () => {
    const t = await ready();
    await t.report([call(1, { publishedAt: "2027-01-10T09:00:00-03:00", deadline: null })]);
    expect(await t.drain()).toBe(0);
    await t.report([call(2, { publishedAt: null, deadline: null })]);
    expect(await t.drain()).toBe(1);
  });

  it("prazo que some da coleta não apaga o já conhecido nem a correção humana", async () => {
    const t = await ready();
    const deadline = async () => (await t.rows("SELECT deadline_date, needs_review FROM calls"))[0];
    await t.report([call(1)]);
    await t.report([call(1, { deadline: null })]);
    expect(await deadline()).toEqual({ deadline_date: "2027-02-05", needs_review: 0 });
    await t.request("PATCH", "/internal/calls/ufmg-2027-chamada-1/deadline", { date: "2027-02-06", time: null, confidence: "high" }, "coletor");
    await t.report([call(1)]);
    expect(await deadline()).toEqual({ deadline_date: "2027-02-06", needs_review: 0 });
    await t.report([call(1, { deadline: { date: "2027-02-08", time: null, confidence: "high" } })]);
    expect(await deadline()).toEqual({ deadline_date: "2027-02-08", needs_review: 1 });
  });

  it("prazo que vence na fila cancela o alerta e devolve a cota", async () => {
    const t = await ready();
    await t.report([call(1)]);
    t.advance(5 * DAY);
    expect(await t.drain()).toBe(0);
    expect(t.sent).toHaveLength(0);
    expect(await t.rows("SELECT status, send_day FROM messages WHERE kind = 'alert'")).toEqual([{ status: "cancelled", send_day: null }]);
  });

  it("reúne chamadas pendentes e respeita universidades retiradas", async () => {
    const t = await ready();
    const other = await t.subscribe("b@exemplo.com", ["ufmg", "ufg"]);
    await t.report([call(1)]);
    await t.report([call(2)], "ufg");
    await t.request("PUT", "/api/subscriptions/me", { universityIds: ["ufg"] }, other.manageToken);
    await t.drain();
    expect(Object.fromEntries(t.sent.map((e) => [e.to, e.subject]))).toEqual({
      "a@exemplo.com": "UFG e UFMG publicaram novas chamadas: confira as listas",
      "b@exemplo.com": "UFG publicou a 2ª chamada: confira a lista",
    });
  });

  it("escapa dados do coletor", async () => {
    const t = await ready();
    await t.report([call(1, { title: `<img src=x onerror="a">\nfalso`, sourceUrl: "https://ufmg.br/?a=1&b='2" })]);
    await t.drain();
    expect(t.sent[0]!.html).not.toContain("<img");
    expect(t.sent[0]!.html).toContain("&lt;img src=x onerror=&quot;a&quot;&gt; falso");
    expect(t.sent[0]!.html).toContain('href="https://ufmg.br/?a=1&amp;b=&#39;2"');
  });
});

describe("fila", () => {
  it("execuções concorrentes enviam cada mensagem uma vez", async () => {
    const sent: Email[] = [];
    const sendEmail = async (email: Email) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      sent.push(email);
      return "sent" as const;
    };
    const t = setup({}, { sendEmail });
    for (let i = 0; i < 10; i++) await t.signup(`p${i}@exemplo.com`);
    await Promise.all([t.drain(), t.drain(), t.drain()]);
    expect(sent).toHaveLength(10);
    expect(new Set(sent.map((e) => e.to)).size).toBe(10);
  });

  it("falha incerta repete com espera, mesma chave e mesmo conteúdo", async () => {
    const t = await ready();
    await t.report([call(1)]);
    t.state.result = "retry";
    await t.drain();
    expect(await t.drain()).toBe(0);
    await t.report([call(1, { title: "mudou" }), call(2)]);
    t.state.result = "sent";
    t.advance(5 * MINUTE);
    await t.drain();
    expect(t.sent).toHaveLength(3);
    const [first, ...rest] = t.sent;
    expect(rest).toContainEqual(first);
    expect(rest.map((e) => e.subject)).toContain("UFMG publicou a 2ª chamada: confira a lista");
  });

  it("queda entre enviar e gravar repete idêntico depois da reserva", async () => {
    const t = await ready();
    await t.report([call(1)]);
    const prepare = t.db.prepare;
    t.db.prepare = (sql) => {
      if (sql.includes("SET status = 'sent'")) throw new Error("queda");
      return prepare(sql);
    };
    await expect(t.drain()).rejects.toThrow("queda");
    t.db.prepare = prepare;
    expect(await t.drain()).toBe(0);
    t.advance(2 * MINUTE);
    expect(await t.drain()).toBe(1);
    expect(t.sent[1]).toEqual(t.sent[0]);
  });

  it("desiste após 10 tentativas, dentro das 24 h da chave de idempotência", async () => {
    const t = await ready();
    await t.report([call(1)]);
    t.state.result = "retry";
    const start = t.state.now.getTime();
    let last = start;
    for (let i = 0; i < 300; i++) {
      const before = t.sent.length;
      await t.drain();
      if (t.sent.length > before) last = t.state.now.getTime();
      t.advance(5 * MINUTE);
    }
    expect(t.sent).toHaveLength(10);
    expect(last - start).toBeLessThan(DAY);
    expect(await t.rows("SELECT status FROM messages WHERE kind = 'alert'")).toEqual([{ status: "failed" }]);
    expect(await hasLostAlerts(t.db, new Date(last))).toBe(true);
    expect(await hasLostAlerts(t.db, new Date(last + 2 * DAY))).toBe(false);
  });

  it("limite do provedor interrompe o lote sem gastar tentativa nem cota", async () => {
    const t = setup();
    await t.signup("a@exemplo.com");
    await t.signup("b@exemplo.com");
    t.state.result = "throttled";
    await t.drain();
    expect(t.sent).toHaveLength(1);
    expect(await t.rows("SELECT sum(attempts) AS n, count(send_day) AS d FROM messages")).toEqual([{ n: 0, d: 0 }]);
    t.state.result = "sent";
    t.advance(15 * MINUTE);
    expect(await t.drain()).toBe(2);
  });

  it("respeita o limite por dia UTC, prioriza alertas e segura confirmações em 20", async () => {
    const t = setup({ EMAIL_DAILY_LIMIT: "22" });
    for (const p of ["a", "b", "c"]) await t.subscribe(`${p}@exemplo.com`);
    await t.report([]);
    for (let i = 0; i < 25; i++) {
      t.state.ip = `198.51.100.${i}`;
      await t.signup(`n${i}@exemplo.com`);
    }
    await t.report([call(1)]);
    // Já saíram 3 confirmações: cabem 3 alertas e mais 16.
    expect(await t.drain()).toBe(19);
    expect(t.sent.slice(0, 3).every((e) => e.subject.includes("1ª chamada"))).toBe(true);
    t.state.now = new Date("2027-02-01T23:59:00Z");
    expect(await t.drain()).toBe(0);
    t.state.now = new Date("2027-02-02T00:00:00Z");
    expect(await t.drain()).toBe(9);
  });

  it("confirmações usam no máximo 20 por dia", async () => {
    const t = setup();
    for (let i = 0; i < 25; i++) {
      t.state.ip = `198.51.100.${i}`;
      await t.signup(`n${i}@exemplo.com`);
    }
    expect(await t.drain()).toBe(20);
  });
});

describe("rotas internas e públicas", () => {
  it("exige a credencial do coletor", async () => {
    const t = setup();
    for (const token of [undefined, "errado", "coletorr"]) {
      expect((await t.request("GET", "/internal/reviews", undefined, token)).status).toBe(401);
    }
    expect((await t.request("GET", "/internal/reviews", undefined, "coletor")).status).toBe(200);
  });

  it("revisão corrige o prazo e resiste à próxima coleta igual", async () => {
    const t = setup();
    const low = call(1, { deadline: { date: "2027-02-03", time: null, confidence: "low" } });
    await t.report([low, call(2)]);
    const reviews = async () => callsResponseSchema.parse(await (await t.request("GET", "/internal/reviews", undefined, "coletor")).json()).calls;
    expect((await reviews()).map((c) => c.id)).toEqual(["ufmg-2027-chamada-1"]);

    const fixed = { date: "2027-02-04", time: "17:00", confidence: "high" };
    const path = "/internal/calls/ufmg-2027-chamada-1/deadline";
    const patched = await t.request("PATCH", path, fixed, "coletor");
    expect(publicCallSchema.parse(await patched.json()).deadline).toEqual(fixed);
    await t.report([low, call(2)]);
    expect(await reviews()).toEqual([]);

    await t.report([low, call(2, { deadline: { date: "2027-02-09", time: null, confidence: "high" } })]);
    expect(await reviews()).toMatchObject([{ externalId: "2027-chamada-2", deadline: { date: "2027-02-09" } }]);
    expect((await t.request("PATCH", path, null, "coletor")).status).toBe(200);
    expect((await t.request("PATCH", path, { date: "x" }, "coletor")).status).toBe(400);
    expect((await t.request("PATCH", "/internal/calls/nada/deadline", null, "coletor")).status).toBe(404);
  });

  it("lista chamadas e estado das fontes", async () => {
    const t = setup();
    await t.report([call(1), call(2, { publishedAt: "2027-02-01T10:00:00-03:00" })]);
    const { calls } = callsResponseSchema.parse(await (await t.app.request("/api/calls?university=ufmg")).json());
    expect(calls.map((c) => c.callNumber)).toEqual([2, 1]);
    expect(await (await t.app.request("/api/calls?university=ufg")).json()).toEqual({ calls: [] });
    expect((await t.app.request("/api/calls?university=usp")).status).toBe(400);

    const health = async () =>
      universitiesResponseSchema.parse(await (await t.app.request("/api/universities")).json()).universities.map((u) => u.health);
    expect(await health()).toEqual(["ok", "never", "never", "never"]);
    expect(await sourcesUpToDate(t.db, t.state.now)).toBe(false);
    for (const id of ["ufg", "unilab", "ufrpe"] as const) await t.report([], id);
    expect(await sourcesUpToDate(t.db, t.state.now)).toBe(true);
    t.advance(2 * HOUR + 1);
    expect(await health()).toEqual(Array(4).fill("stale"));
    expect(await sourcesUpToDate(t.db, t.state.now)).toBe(false);

    // Sem data de publicação, uma chamada antiga não pode aparecer como a mais recente.
    await t.report([call(3, { publishedAt: null, deadline: { date: "2026-07-13", time: null, confidence: "high" } })], "unilab");
    const all = callsResponseSchema.parse(await (await t.app.request("/api/calls")).json()).calls;
    expect(all.map((c) => c.callNumber)).toEqual([2, 1, 3]);
  });
});
