import type { DetectedCall, UniversityId } from "@fui-chamado/shared";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import type { Deps, Email, SendResult } from "../src/ports.ts";
import { processQueue } from "../src/queue.ts";
import { openSqlite } from "../src/sqlite.ts";

export const baseEnv = {
  ENVIRONMENT: "local",
  PUBLIC_BASE_URL: "https://exemplo.test/",
  COLLECTOR_TOKEN: "coletor",
  TOKEN_SECRET: "segredo",
  EMAIL_PROVIDER: "mailpit",
  MAILPIT_URL: "http://127.0.0.1:1",
  EMAIL_FROM: "Fui Chamado? <avisos@exemplo.test>",
};

export function setup(env: Record<string, string> = {}, overrides: Partial<Deps> = {}) {
  const { db } = openSqlite(":memory:");
  const sent: Email[] = [];
  const state = { now: new Date("2027-02-01T12:00:00Z"), ip: "203.0.113.1", result: "sent" as SendResult };
  const deps: Deps = {
    config: loadConfig({ ...baseEnv, ...env }),
    db,
    putPdf: async () => true,
    sendEmail: async (email) => {
      sent.push(email);
      return state.result;
    },
    verifyTurnstile: async (token) => token !== "ruim",
    now: () => state.now,
    ...overrides,
  };
  const app = createApp(deps, () => state.ip);

  const request = async (method: string, path: string, body?: unknown, token?: string) =>
    app.request(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  const signup = (email: string, universityIds: UniversityId[] = ["ufmg"], turnstileToken = "") =>
    request("POST", "/api/subscriptions", { email, universityIds, turnstileToken });
  const drain = (max = 50) => processQueue(deps, { max, pauseMs: 0 });
  const advance = (ms: number) => void (state.now = new Date(state.now.getTime() + ms));
  const report = async (calls: DetectedCall[], universityId: UniversityId = "ufmg") => {
    const response = await request(
      "POST",
      "/internal/reports",
      { status: "ok", runId: "r", universityId, checkedAt: state.now.toISOString(), calls },
      "coletor",
    );
    return (await response.json()) as { accepted: boolean; newCalls: number; baseline: boolean };
  };
  /** Cadastra e confirma pelo link do e-mail; limpa a caixa. */
  const subscribe = async (email: string, universityIds: UniversityId[] = ["ufmg"]) => {
    await signup(email, universityIds);
    await drain();
    const token = linkToken(sent.findLast((e) => e.to === email)!);
    const response = await request("POST", "/api/subscriptions/confirm", { token });
    sent.length = 0;
    return (await response.json()) as { state: string; manageToken: string };
  };
  const rows = async (sql: string) => (await db.prepare(sql).all<Record<string, unknown>>()).results;
  return { deps, db, app, sent, state, request, signup, drain, advance, report, subscribe, rows };
}

export const linkToken = (email: Email) => /#token=(\S+)/.exec(email.text)![1]!;

export const call = (n: number, extra: Partial<DetectedCall> = {}): DetectedCall => ({
  externalId: `2027-chamada-${n}`,
  edition: 2027,
  callNumber: n,
  title: `${n}ª chamada`,
  publishedAt: "2027-02-01T09:00:00-03:00",
  deadline: { date: "2027-02-05", time: "18:00", confidence: "high" },
  sourceUrl: "https://ufmg.br/sisu",
  documentUrl: "https://ufmg.br/lista.pdf",
  documentSha256: null,
  ...extra,
});
