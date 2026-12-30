import { describe, expect, it } from "vitest";
import { findEndDates, parseDate, parseTime, resolveDeadline } from "../src/deadline.ts";

const read = (text: string, publishedOn: string | null = null) => resolveDeadline(findEndDates(text, 2026), publishedOn);

describe("prazos em português", () => {
  it.each([
    ["até as 17h do dia 7 de setembro de 2026", "2026-09-07", "17:00", "high"],
    ["até as 23 horas e 59 minutos (horário oficial de Brasília) do dia 07 de setembro de 2026", "2026-09-07", "23:59", "high"],
    ["a partir das 08:00 horas do dia 19/08/2026 até às 23:59 horas do dia 21/08/2026.", "2026-08-21", "23:59", "high"],
    ["Das 08h do dia\n18/05/2026\nás\n23:59h do dia\n20/05/2026", "2026-05-20", "23:59", "high"],
    ["Prazo: até 1º de março de 2026, às 17h30", "2026-03-01", "17:30", "high"],
    ["Pré-matrícula 18 a 20 de maio de 2026", "2026-05-20", null, "high"],
    ["16/03/2026 e 17/03/2026", "2026-03-17", null, "high"],
    ["29/01 a 02/02/2026", "2026-02-02", null, "high"],
    ["matrícula de 5 a 7/09", "2026-09-07", null, "low"],
    ["envio até 10/03", "2026-03-10", null, "low"],
  ])("%s", (text, date, time, confidence) => {
    expect(read(text)).toEqual({ date, time, confidence });
  });

  it.each(["Resultado em 11/09/2026", "até 31/02/2026", "até o fim do mês", "de 20/05/2026 a 18/05/2026", ""])(
    "não inventa prazo: %s",
    (text) => expect(read(text)).toBeNull(),
  );

  it("datas divergentes viram low com a mais próxima", () => {
    expect(read("até 10/03/2026. Bahia: até 12/03/2026")).toEqual({ date: "2026-03-10", time: null, confidence: "low" });
  });

  it("horas divergentes viram low sem hora", () => {
    expect(read("até as 17h do dia 10/03/2026; até as 23:59 do dia 10/03/2026")).toEqual({
      date: "2026-03-10", time: null, confidence: "low",
    });
  });

  it("prazo incoerente com a publicação vira low", () => {
    expect(read("até 10/03/2026", "2026-03-20")?.confidence).toBe("low");
    expect(read("até 10/09/2026", "2026-03-20")?.confidence).toBe("low");
  });

  it("valida data e hora", () => {
    expect(parseDate("29/02/2028", 0)?.date).toBe("2028-02-29");
    expect(parseDate("29/02/2026", 0)).toBeNull();
    expect(parseTime("24h")).toBeNull();
    expect(parseTime("17 horas")).toBe("17:00");
  });
});
