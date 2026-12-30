import { describe, expect, it } from "vitest";
import { describeDeadline, localDateTime, relativeTime } from "../src/lib/dates.ts";
import { readToken } from "../src/lib/token.ts";
import { safeUrl } from "../src/lib/url.ts";

const now = new Date("2026-03-14T15:00:00Z"); // 12:00 em São Paulo, sábado

describe("relativeTime", () => {
  it.each([
    ["2026-03-14T14:59:30Z", "agora mesmo"],
    ["2026-03-14T15:10:00Z", "agora mesmo"],
    ["2026-03-14T11:48:00-03:00", "há 12 min"],
    ["2026-03-14T14:00:00Z", "há 1 h"],
    ["2026-03-13T15:00:00Z", "há 1 dia"],
    ["2026-03-11T15:00:00Z", "há 3 dias"],
  ])("%s vira %s", (iso, text) => expect(relativeTime(iso, now)).toBe(text));
});

it("localDateTime usa o dia de São Paulo, não o de UTC", () => {
  expect(localDateTime(new Date("2026-03-15T02:59:00Z"))).toEqual({ date: "2026-03-14", time: "23:59" });
  expect(localDateTime(new Date("2026-03-15T03:00:00Z"))).toEqual({ date: "2026-03-15", time: "00:00" });
});

describe("describeDeadline", () => {
  const high = (date: string, time: string | null) => describeDeadline({ date, time, confidence: "high" }, now);

  it("não mostra data sem confiança alta", () => {
    const low = describeDeadline({ date: "2026-03-20", time: "18:00", confidence: "low" }, now);
    expect(low).toEqual(describeDeadline(null, now));
    expect(low.kind).toBe("unconfirmed");
    expect(low.text).not.toMatch(/\d/);
  });
  it("prazo futuro", () => {
    expect(high("2026-03-16", "18:00").text).toBe("Prazo: segunda-feira, 16 de março de 2026, até 18:00");
    expect(high("2026-03-16", null).text).toContain("Confira o horário no documento");
  });
  it("prazo de hoje antes, no minuto e depois do limite", () => {
    expect(high("2026-03-14", "12:01")).toEqual({ kind: "today", text: "Prazo termina hoje, até 12:01" });
    expect(high("2026-03-14", "12:00").kind).toBe("past");
    expect(high("2026-03-14", null).kind).toBe("today");
  });
  it("prazo vencido", () => {
    expect(high("2026-03-13", null)).toEqual({ kind: "past", text: "Prazo encerrado em 13 de março de 2026" });
  });
});

describe("readToken", () => {
  it.each([
    ["#token=abc.DEF-_1", "abc.DEF-_1"],
    ["#x=1&token=a%2Eb", "a.b"],
    ["", null],
    ["#", null],
    ["#token=", null],
    ["#outro=1", null],
    [`#token=${"a".repeat(501)}`, null],
  ])("%s", (hash, token) => expect(readToken(hash)).toBe(token));
});

it("safeUrl aceita só http e https", () => {
  expect(safeUrl("https://www.ufmg.br/sisu")).toBe("https://www.ufmg.br/sisu");
  expect(safeUrl("javascript:alert(1)")).toBeNull();
  expect(safeUrl("/relativo")).toBeNull();
  expect(safeUrl(null)).toBeNull();
});
