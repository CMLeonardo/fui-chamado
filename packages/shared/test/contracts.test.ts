import { expect, test } from "vitest";
import { collectorReportSchema, createSubscriptionSchema } from "../src/index.ts";

const call = {
  externalId: "2026-chamada-14", edition: 2026, callNumber: 14, title: "14ª chamada",
  publishedAt: "2026-09-04T20:31:00-03:00",
  deadline: { date: "2026-09-07", time: null, confidence: "high" },
  sourceUrl: "https://www.ufmg.br/sisu/", documentUrl: null, documentSha256: null,
};
const report = { status: "ok", runId: "r1", universityId: "ufmg", checkedAt: "2026-09-04T23:40:00Z", calls: [call] };

test("aceita relatório válido", () => {
  expect(collectorReportSchema.parse(report)).toEqual(report);
});
test("rejeita universidade desconhecida, URL insegura e hora inválida", () => {
  expect(collectorReportSchema.safeParse({ ...report, universityId: "xyz" }).success).toBe(false);
  expect(collectorReportSchema.safeParse({ ...report, calls: [{ ...call, sourceUrl: "javascript:alert(1)" }] }).success).toBe(false);
  expect(collectorReportSchema.safeParse({ ...report, calls: [{ ...call, deadline: { ...call.deadline, time: "25:00" } }] }).success).toBe(false);
});
test("normaliza e-mail e remove universidades repetidas", () => {
  expect(createSubscriptionSchema.parse({ email: " Ana@Exemplo.com ", universityIds: ["ufg", "ufg"], turnstileToken: "" }))
    .toEqual({ email: "ana@exemplo.com", universityIds: ["ufg"], turnstileToken: "" });
});
