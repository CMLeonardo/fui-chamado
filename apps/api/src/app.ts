import {
  collectorReportSchema,
  confirmSubscriptionSchema,
  createSubscriptionSchema,
  deadlineSchema,
  universityIdSchema,
  updateSubscriptionSchema,
  type ConfirmResponse,
  type ErrorResponse,
  type Subscription,
} from "@fui-chamado/shared";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { z } from "zod";
import { listCalls, listReviews, listUniversities, reviewDeadline, saveReport } from "./calls.ts";
import type { Deps } from "./ports.ts";
import { allowSignup, confirmPerson, deletePerson, findConfirmed, getInterests, requestSubscription, setInterests, type Person } from "./subscribers.ts";
import { createToken, sameSecret, verifyToken } from "./tokens.ts";

const MAX_PDF_BYTES = 20 * 1024 * 1024;

class ApiError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 413 | 429;
  readonly code: ErrorResponse["error"]["code"];
  constructor(status: ApiError["status"], code: ApiError["code"], message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const invalid = (message = "Dados inválidos.") => new ApiError(400, "invalid_request", message);
const badLink = () => new ApiError(401, "unauthorized", "Link inválido ou vencido. Peça um novo pela página inicial.");

async function readBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => undefined));
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((i) => i.path.join(".")).filter(Boolean))].slice(0, 5);
    throw invalid(fields.length ? `Dados inválidos em: ${fields.join(", ")}.` : undefined);
  }
  return parsed.data;
}

const bearer = (c: Context) => /^Bearer (\S+)$/i.exec(c.req.header("Authorization") ?? "")?.[1] ?? "";
const limitBody = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new ApiError(413, "invalid_request", "Conteúdo grande demais.");
    },
  });

function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, Math.min(2, at - 1))}***${email.slice(at)}`;
}

/** Caminhos desta aplicação; o resto é do site estático. */
export const isApiPath = (path: string): boolean => /^\/(api|internal)(\/|$)/.test(path);

export function createApp(deps: Deps, clientIp: (c: Context) => string) {
  const { config, db, now } = deps;
  const app = new Hono<{ Variables: { person: Person } }>();

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return c.json({ error: { code: error.code, message: error.message } } satisfies ErrorResponse, error.status);
    }
    // Só o caminho: a query pode ter token.
    console.error(JSON.stringify({ event: "request_failed", method: c.req.method, path: c.req.path, error: error.name, message: error.message }));
    return c.json({ error: { code: "internal", message: "Algo deu errado. Tente de novo em instantes." } } satisfies ErrorResponse, 500);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Não encontrado." } } satisfies ErrorResponse, 404));
  app.use(async (c, next) => {
    await next();
    if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
  });
  app.use("/api/*", limitBody(16 * 1024));

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/universities", async (c) => {
    c.header("Cache-Control", "public, max-age=60");
    return c.json({ universities: await listUniversities(db, now()) });
  });

  app.get("/api/calls", async (c) => {
    const university = universityIdSchema.optional().safeParse(c.req.query("university"));
    if (!university.success) throw invalid("Universidade desconhecida.");
    c.header("Cache-Control", "public, max-age=60");
    return c.json({ calls: await listCalls(db, university.data) });
  });

  app.post("/api/subscriptions", async (c) => {
    const body = await readBody(c, createSubscriptionSchema);
    const ip = clientIp(c);
    if (!(await allowSignup(deps, ip))) throw new ApiError(429, "rate_limited", "Muitas tentativas. Espere uma hora e tente de novo.");
    if (!(await deps.verifyTurnstile(body.turnstileToken, ip))) {
      throw new ApiError(403, "turnstile_failed", "Não conseguimos confirmar que você é uma pessoa. Tente de novo.");
    }
    await requestSubscription(deps, body.email, body.universityIds);
    return c.json({ accepted: true }, 202);
  });

  app.post("/api/subscriptions/confirm", async (c) => {
    const { token } = await readBody(c, confirmSubscriptionSchema);
    const claims = await verifyToken(config.TOKEN_SECRET, "confirm", token, now());
    const person = claims && (await confirmPerson(deps, claims));
    if (!person || person.status === "pending") throw badLink();
    const manageToken = await createToken(config.TOKEN_SECRET, "manage", claims);
    return c.json({ state: person.status, manageToken } satisfies ConfirmResponse);
  });

  app.use("/api/subscriptions/me", async (c, next) => {
    const claims = await verifyToken(config.TOKEN_SECRET, "manage", bearer(c), now());
    const person = claims && (await findConfirmed(db, claims));
    if (!person) throw badLink();
    c.set("person", person);
    await next();
  });
  app.get("/api/subscriptions/me", async (c) => {
    const { id, email } = c.var.person;
    return c.json({ emailMasked: maskEmail(email), universityIds: await getInterests(db, id) } satisfies Subscription);
  });
  app.put("/api/subscriptions/me", async (c) => {
    const { universityIds } = await readBody(c, updateSubscriptionSchema);
    const { id, email } = c.var.person;
    await setInterests(db, id, universityIds);
    return c.json({ emailMasked: maskEmail(email), universityIds } satisfies Subscription);
  });
  app.delete("/api/subscriptions/me", async (c) => {
    const { id, token_version } = c.var.person;
    await deletePerson(deps, { personId: id, version: token_version });
    return c.body(null, 204);
  });

  // Alguns leitores abrem o endereço do cabeçalho no navegador. GET só mostra o botão.
  app.get("/api/unsubscribe", (c) =>
    c.html(
      `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="referrer" content="no-referrer"><title>Parar de receber</title><h1>Parar de receber avisos?</h1><p>Seu cadastro será apagado.</p><form method="post"><button>Apagar meu cadastro</button></form></html>`,
    ),
  );
  app.post("/api/unsubscribe", async (c) => {
    const claims = await verifyToken(config.TOKEN_SECRET, "unsubscribe", c.req.query("token") ?? "", now());
    if (!claims) throw badLink();
    await deletePerson(deps, claims);
    return c.text("Pronto: seu cadastro foi apagado e você não receberá mais avisos.");
  });

  app.use("/internal/*", async (c, next) => {
    if (!(await sameSecret(config.COLLECTOR_TOKEN, bearer(c)))) throw new ApiError(401, "unauthorized", "Credencial inválida.");
    await next();
  });
  app.post("/internal/reports", limitBody(2 * 1024 * 1024), async (c) =>
    c.json(await saveReport(db, await readBody(c, collectorReportSchema), now())),
  );
  app.put("/internal/documents/:sha256", async (c) => {
    const sha256 = c.req.param("sha256");
    // O tamanho declarado basta: o servidor HTTP não entrega mais bytes que o Content-Length.
    const size = Number(c.req.header("Content-Length"));
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw invalid("Hash inválido.");
    if (c.req.header("Content-Type")?.split(";")[0]?.trim() !== "application/pdf") throw invalid("Envie application/pdf.");
    if (!size || !c.req.raw.body) throw invalid("Content-Length obrigatório.");
    if (size > MAX_PDF_BYTES) throw new ApiError(413, "invalid_request", "Documento acima de 20 MB.");
    if (!(await deps.putPdf(sha256, c.req.raw.body))) throw invalid("O conteúdo não corresponde ao hash.");
    return c.body(null, 204);
  });
  app.get("/internal/reviews", async (c) => c.json({ calls: await listReviews(db) }));
  app.patch("/internal/calls/:id/deadline", limitBody(1024), async (c) => {
    const call = await reviewDeadline(db, c.req.param("id"), await readBody(c, deadlineSchema.nullable()));
    if (!call) throw new ApiError(404, "not_found", "Chamada não encontrada.");
    return c.json(call);
  });

  return app;
}
