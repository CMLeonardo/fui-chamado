import { z } from "zod";

/** Fonte única de verdade dos contratos entre coletor, API e site. */

export const UNIVERSITIES = [
  { id: "ufmg", acronym: "UFMG", name: "Universidade Federal de Minas Gerais", uf: "MG" },
  { id: "ufg", acronym: "UFG", name: "Universidade Federal de Goiás", uf: "GO" },
  { id: "unilab", acronym: "Unilab", name: "Universidade da Integração Internacional da Lusofonia Afro-Brasileira", uf: "CE" },
  { id: "ufrpe", acronym: "UFRPE", name: "Universidade Federal Rural de Pernambuco", uf: "PE" },
] as const;

export type UniversityId = (typeof UNIVERSITIES)[number]["id"];
export const universityIdSchema = z.enum(
  UNIVERSITIES.map((u) => u.id) as [UniversityId, ...UniversityId[]],
);

const isoDateTime = z.iso.datetime({ offset: true });
const httpsUrl = z.url({ protocol: /^https?$/ }).max(2000);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

/** Prazo no fuso da universidade (America/Sao_Paulo no MVP). time ausente = documento não informa hora. */
export const deadlineSchema = z.object({
  date: z.iso.date(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable(),
  /** low: a API avisa mesmo assim, sem afirmar a data, e envia para revisão. */
  confidence: z.enum(["high", "low"]),
});
export type Deadline = z.infer<typeof deadlineSchema>;

export const detectedCallSchema = z.object({
  /** Estável entre execuções, único por universidade. Ex.: "2026-chamada-14". Nunca derivar de hash do conteúdo. */
  externalId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  edition: z.number().int().min(2020).max(2100),
  callNumber: z.number().int().positive().nullable(),
  title: z.string().trim().min(1).max(200),
  publishedAt: isoDateTime.nullable(),
  deadline: deadlineSchema.nullable(),
  /** Página oficial para a pessoa abrir. */
  sourceUrl: httpsUrl,
  documentUrl: httpsUrl.nullable(),
  documentSha256: sha256.nullable(),
});
export type DetectedCall = z.infer<typeof detectedCallSchema>;

/** POST /internal/reports: um por universidade por execução. */
export const collectorReportSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ok"),
    runId: z.string().min(1).max(100),
    universityId: universityIdSchema,
    checkedAt: isoDateTime,
    calls: z.array(detectedCallSchema).max(200),
  }),
  z.object({
    status: z.literal("error"),
    runId: z.string().min(1).max(100),
    universityId: universityIdSchema,
    checkedAt: isoDateTime,
    /** Sem conteúdo de documento: pode conter nomes. */
    error: z.string().min(1).max(500),
  }),
]);
export type CollectorReport = z.infer<typeof collectorReportSchema>;

export const reportResponseSchema = z.object({
  accepted: z.literal(true),
  newCalls: z.number().int().nonnegative(),
  /** true na primeira coleta com sucesso: chamadas antigas são gravadas sem gerar alerta. */
  baseline: z.boolean(),
});
export type ReportResponse = z.infer<typeof reportResponseSchema>;

const universityIds = z
  .array(universityIdSchema)
  .min(1)
  .max(UNIVERSITIES.length)
  .transform((ids) => [...new Set(ids)]);

export const createSubscriptionSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  universityIds,
  turnstileToken: z.string().max(4096),
});
export const updateSubscriptionSchema = z.object({ universityIds });
export const confirmSubscriptionSchema = z.object({ token: z.string().min(1).max(500) });

export const subscriptionSchema = z.object({
  /** Mascarado: "ma***@exemplo.com". */
  emailMasked: z.string(),
  universityIds: z.array(universityIdSchema),
});
export type Subscription = z.infer<typeof subscriptionSchema>;

export const confirmResponseSchema = z.object({
  /** active: receberá alertas. waitlist: o beta está cheio. */
  state: z.enum(["active", "waitlist"]),
  manageToken: z.string(),
});
export type ConfirmResponse = z.infer<typeof confirmResponseSchema>;

export const universityStatusSchema = z.object({
  id: universityIdSchema,
  acronym: z.string(),
  name: z.string(),
  uf: z.string(),
  /** Última verificação com sucesso. */
  lastSuccessAt: isoDateTime.nullable(),
  health: z.enum(["ok", "stale", "error", "never"]),
});
export type UniversityStatus = z.infer<typeof universityStatusSchema>;

export const publicCallSchema = detectedCallSchema
  .omit({ documentSha256: true })
  .extend({ id: z.string(), universityId: universityIdSchema, detectedAt: isoDateTime });
export type PublicCall = z.infer<typeof publicCallSchema>;

export const universitiesResponseSchema = z.object({ universities: z.array(universityStatusSchema) });
export const callsResponseSchema = z.object({ calls: z.array(publicCallSchema) });

export const errorResponseSchema = z.object({
  error: z.object({
    code: z.enum(["invalid_request", "unauthorized", "not_found", "rate_limited", "turnstile_failed", "internal"]),
    message: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
