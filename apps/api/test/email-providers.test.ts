import { afterEach, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.ts";
import { createEmailSender } from "../src/email-providers.ts";
import { baseEnv } from "./helpers.ts";

afterEach(() => vi.unstubAllGlobals());

const email = { to: "a@exemplo.com", subject: "s", html: "h", text: "t", headers: { X: "1" }, idempotencyKey: "chave" };

it("traduz as respostas do Resend e manda a chave de idempotência", async () => {
  const send = createEmailSender(loadConfig({ ...baseEnv, EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_x" }));
  const cases = [
    [200, "{}", "sent"],
    [409, '{"name":"invalid_idempotent_request"}', "sent"],
    [409, '{"name":"concurrent_idempotent_requests"}', "retry"],
    [422, "{}", "rejected"],
    [403, "{}", "unauthorized"],
    [429, "{}", "throttled"],
    [500, "{}", "retry"],
  ] as const;
  for (const [status, body, expected] of cases) {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response(body, { status }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await send(email)).toBe(expected);
    expect(new Headers(fetchMock.mock.calls[0]![1].headers as Record<string, string>).get("Idempotency-Key")).toBe("chave");
  }
});

it("usa o formato do Mailpit", async () => {
  const fetchMock = vi.fn(async (_url: URL, _init: RequestInit) => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  expect(await createEmailSender(loadConfig(baseEnv))(email)).toBe("sent");
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url.href).toBe("http://127.0.0.1:1/api/v1/send");
  expect(JSON.parse(init.body as string)).toMatchObject({
    From: { Name: "Fui Chamado?", Email: "avisos@exemplo.test" },
    To: [{ Email: "a@exemplo.com" }],
    Headers: { X: "1" },
  });
});

it("encaminha as respostas para o contato do projeto, se definido", async () => {
  const fetchMock = vi.fn(async (_url: unknown, _init: RequestInit) => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
  const env = { ...baseEnv, EMAIL_REPLY_TO: "ajuda@exemplo.com" };
  await createEmailSender(loadConfig({ ...env, EMAIL_PROVIDER: "resend", RESEND_API_KEY: "re_x" }))(email);
  await createEmailSender(loadConfig(env))(email);
  await createEmailSender(loadConfig(baseEnv))(email);
  const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body as string));
  expect(bodies[0].reply_to).toBe("ajuda@exemplo.com");
  expect(bodies[1].ReplyTo).toEqual([{ Email: "ajuda@exemplo.com" }]);
  expect(bodies[2]).not.toHaveProperty("ReplyTo");
});
