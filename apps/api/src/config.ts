import { z } from "zod";

const limit = (fallback: number) =>
  z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().int().nonnegative().default(fallback));
const text = z.string().trim().default("");

const configSchema = z
  .object({
    ENVIRONMENT: z.enum(["local", "demo", "production"]),
    PUBLIC_BASE_URL: z.url({ protocol: /^https?$/ }).transform((url) => url.replace(/\/+$/, "")),
    COLLECTOR_TOKEN: z.string().min(1),
    TOKEN_SECRET: z.string().min(1),
    EMAIL_PROVIDER: z.enum(["resend", "mailpit"]),
    EMAIL_FROM: z.string().min(3),
    EMAIL_REPLY_TO: z.union([z.literal(""), z.email()]).default(""),
    RESEND_API_KEY: text,
    MAILPIT_URL: text,
    TURNSTILE_SECRET: text,
    EMAIL_DAILY_LIMIT: limit(100),
    ACTIVE_SUBSCRIBERS_LIMIT: limit(80),
  })
  .superRefine((c, ctx) => {
    const fail = (name: string, message: string) => ctx.addIssue({ code: "custom", path: [name], message });
    if (c.EMAIL_PROVIDER === "resend" && !c.RESEND_API_KEY) fail("RESEND_API_KEY", "obrigatório com resend");
    if (c.EMAIL_PROVIDER === "mailpit" && !c.MAILPIT_URL) fail("MAILPIT_URL", "obrigatório com mailpit");
    if (c.ENVIRONMENT !== "local") {
      if (!c.TURNSTILE_SECRET) fail("TURNSTILE_SECRET", "vazio só é aceito com ENVIRONMENT=local");
      for (const name of ["COLLECTOR_TOKEN", "TOKEN_SECRET"] as const) {
        if (c[name].length < 32) fail(name, "use ao menos 32 caracteres");
      }
      if (c.COLLECTOR_TOKEN === c.TOKEN_SECRET) fail("TOKEN_SECRET", "deve ser diferente de COLLECTOR_TOKEN");
    }
  });
export type Config = z.infer<typeof configSchema>;

/** Lança erro com o nome das variáveis inválidas, nunca com os valores. */
export function loadConfig(env: object): Config {
  const parsed = configSchema.safeParse(env);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  throw new Error(`Configuração inválida. ${issues.join("; ")}`);
}
