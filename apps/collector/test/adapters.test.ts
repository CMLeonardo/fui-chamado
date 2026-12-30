import { collectorReportSchema } from "@fui-chamado/shared";
import { describe, expect, it } from "vitest";
import { assertEdition, readInstructions } from "../src/adapters/common.ts";
import * as ufg from "../src/adapters/ufg.ts";
import * as ufmg from "../src/adapters/ufmg.ts";
import * as ufrpe from "../src/adapters/ufrpe.ts";
import * as unilab from "../src/adapters/unilab.ts";
import { HttpError, StructureError } from "../src/errors.ts";
import { looksNominal } from "../src/pdf.ts";
import { findEndDates, resolveDeadline } from "../src/deadline.ts";
import { fakeHttp, fixture, page } from "./helpers.ts";

const now = new Date("2026-09-05T12:00:00Z");
const changed = (url: string) => ({ url, html: "<html><body><h1>Site novo</h1><a href='/x'>Início</a></body></html>" });
const assertContract = (calls: unknown[]) =>
  collectorReportSchema.parse({ status: "ok", runId: "r", universityId: "ufmg", checkedAt: now.toISOString(), calls });

describe("UFMG", () => {
  const HOME = "https://www.ufmg.br/sisu/";
  const LIST = "https://www.ufmg.br/sisu/lista-de-espera-sisu-ufmg-2026/";

  it("lê a lista e passa sozinha para 2027", () => {
    expect(ufmg.parseHome(page(HOME, "ufmg-home.html"))).toEqual({ edition: 2026, url: LIST });
    const next = fixture("ufmg-home.html") + '<a href="/sisu/lista-de-espera-sisu-ufmg-2027/">Lista de Espera</a>';
    expect(ufmg.parseHome({ url: HOME, html: next }).edition).toBe(2027);
    expect(ufmg.parseList(page(LIST, "ufmg-lista.html"), 2026).map((c) => c.callNumber)).toEqual([14, 5]);
  });

  it("lê a página da chamada e o prazo das instruções", () => {
    const call = ufmg.parseCallPage(page(HOME, "ufmg-chamada-14.html"), 14);
    expect(call.publishedOn).toBe("2026-09-04");
    expect(call.instructionsUrl).toMatch(/Instrucoes-14a-Chamada\.pdf$/);
    expect(ufmg.parseInstructions(fixture("ufmg-instrucoes-14.txt"), 2026, "2026-09-04")).toEqual({
      date: "2026-09-07", time: "23:59", confidence: "high",
    });
  });

  it("estrutura alterada é erro", () => {
    expect(() => ufmg.parseHome(changed(HOME))).toThrow(StructureError);
    expect(() => ufmg.parseList(changed(LIST), 2026)).toThrow(StructureError);
    expect(() => ufmg.parseCallPage(changed(LIST), 14)).toThrow(StructureError);
    const renamed = fixture("ufmg-lista.html").replace("14ª Chamada", "Décima quarta chamada");
    expect(() => ufmg.parseList({ url: LIST, html: renamed }, 2026)).toThrow(StructureError);
  });

  it("coleta completa respeita o limite, o contrato e o identificador estável", async () => {
    const http = fakeHttp({
      [HOME]: fixture("ufmg-home.html"),
      [LIST]: fixture("ufmg-lista.html"),
      "https://www.ufmg.br/sisu/14a-chamada-da-lista-de-espera-sisu-ufmg-2026/": fixture("ufmg-chamada-14.html"),
    });
    const { calls } = await ufmg.ufmg.collect({ http, now, limit: 1 });
    assertContract(calls);
    // O PDF responde 404: a chamada sai mesmo assim, sem prazo.
    expect(calls).toMatchObject([{ externalId: "2026-chamada-14", deadline: null, documentSha256: null }]);
  });
});

describe("UFG", () => {
  const HOME = "https://sisu.ufg.br/";

  it("reconhece as chamadas da lista de espera e os cronogramas", () => {
    const home = ufg.parseHome(page(HOME, "ufg-home.html"));
    expect(home.edition).toBe(2026);
    expect(home.calls).toEqual([
      { callNumber: 4, publishedOn: "2026-03-20" },
      { callNumber: 3, publishedOn: "2026-03-13" },
      { callNumber: 2, publishedOn: "2026-02-12" },
    ]);
    expect(home.scheduleUrls).toHaveLength(2);
    expect(ufg.parseHome({ url: HOME, html: fixture("ufg-home.html").replaceAll("2026", "2027") }).edition).toBe(2027);
  });

  it.each([[2, "2026-02-18"], [3, "2026-03-17"]])("prazo da %iª chamada no cronograma", (n, date) => {
    expect(resolveDeadline(ufg.parseSchedule(fixture("ufg-cronograma.txt"), n, 2026))).toEqual({
      date, time: "17:00", confidence: "high",
    });
  });

  it("chamada fora do cronograma fica sem prazo", () => {
    expect(ufg.parseSchedule(fixture("ufg-cronograma.txt"), 5, 2026)).toEqual([]);
  });

  it("estrutura alterada é erro", () => {
    expect(() => ufg.parseHome(changed(HOME))).toThrow(StructureError);
    const renamed = fixture("ufg-home.html").replace("Aprovados_na_4a_chamada.pdf", "Lista_quarta.pdf");
    expect(() => ufg.parseHome({ url: HOME, html: renamed })).toThrow(StructureError);
  });
});

describe("Unilab", () => {
  const URL_ = "https://unilab.edu.br/editais-pro-reitoria-de-graduacao/";

  it("separa Sisu e Sisu+, ignora a chamada regular e outros processos", () => {
    const { edition, calls } = unilab.parsePage(page(URL_, "unilab-editais.html"));
    expect(edition).toBe(2026);
    expect(calls.map((c) => [c.series, c.callNumber, c.calendarUrl?.split("/uploads/")[1]])).toEqual([
      ["sisu-mais", 1, "2026/07/Calendario_Sisu_2026_assinado_compressed.pdf"],
      ["sisu", 2, "2026/04/Calendario_Sisu_2026_assinado.pdf"],
      ["sisu", 1, "2026/02/Calendario_Sisu_2026_assinado.pdf"],
    ]);
  });

  it("passa para 2027 quando o bloco novo aparece", () => {
    const next = '<details><summary>SISU – LISTA DE ESPERA – INGRESSO 2027</summary><a href="/a.pdf">Convocação para pré-matrícula</a></details>';
    const { edition, calls } = unilab.parsePage({ url: URL_, html: fixture("unilab-editais.html") + next });
    expect([edition, calls.length]).toEqual([2027, 1]);
  });

  it("lê o calendário", () => {
    expect(resolveDeadline(findEndDates(fixture("unilab-calendario.txt"), 2026))).toEqual({
      date: "2026-05-20", time: "23:59", confidence: "high",
    });
  });

  it("estrutura alterada é erro", () => {
    expect(() => unilab.parsePage(changed(URL_))).toThrow(StructureError);
    const renamed = fixture("unilab-editais.html").replace("Convocação para pré-matrícula 2ª LE", "Chamados 2ª LE");
    expect(() => unilab.parsePage({ url: URL_, html: renamed })).toThrow(StructureError);
  });
});

describe("UFRPE", () => {
  const HOME = "https://ufrpe.br/central-do-sisu/";
  const NEWS = "http://ufrpe.br/central-do-sisu/not%C3%ADcias-sisu-2026/";
  const NINTH = "https://ufrpe.br/not%C3%ADcias/divulgado-o-resultado-dosas-candidatosas-aprovadosas-na-nona-lista-de-espera-do-sisu-2026/";

  it("encontra a edição e só as notícias de convocação", () => {
    expect(ufrpe.parseHome(page(HOME, "ufrpe-central.html"))).toEqual({ edition: 2026, url: NEWS });
    const articles = ufrpe.parseNews(page(NEWS, "ufrpe-noticias-sisu.html"));
    expect(articles).toHaveLength(2);
    expect(articles[0]!.url).toBe(NINTH);
    expect(articles[1]!.url).toMatch(/^https:\/\/ufrpe\.br\/not%C3%ADcias\/.*primeira/);
  });

  it("lê número, publicação e prazo da notícia", () => {
    expect(ufrpe.parseArticle(page(NINTH, "ufrpe-convocacao-9.html"))).toEqual({
      series: "sisu", edition: 2026, callNumber: 9, publishedOn: "2026-08-17",
      deadline: { date: "2026-08-21", time: "23:59", confidence: "high" },
    });
  });

  it("separa Sisu+ e rebaixa a confiança se o texto cita outra chamada", () => {
    const html = fixture("ufrpe-convocacao-9.html").replace("na nona lista de espera do SiSU 2026", "na décima primeira lista de espera do SiSU+ 2026");
    expect(ufrpe.parseArticle({ url: NINTH, html })).toMatchObject({
      series: "sisu-mais", callNumber: 11, deadline: { confidence: "low" },
    });
  });

  it("notícia geral recente de 2027 troca a edição", async () => {
    const url = NINTH.replace("2026", "2027");
    const http = fakeHttp({
      [HOME]: fixture("ufrpe-central.html"),
      [NEWS]: fixture("ufrpe-noticias-sisu.html"),
      "https://ufrpe.br/not%C3%ADcias/": `<a href="${url}">nova</a>`,
      [url]: fixture("ufrpe-convocacao-9.html").replaceAll("2026", "2027"),
    });
    const { calls } = await ufrpe.ufrpe.collect({ http, now: new Date("2027-02-20T12:00:00Z"), limit: 4 });
    assertContract(calls);
    expect(calls.map((c) => c.externalId)).toEqual(["2027-chamada-9"]);
  });

  it("estrutura alterada é erro", () => {
    expect(() => ufrpe.parseHome(changed(HOME))).toThrow(StructureError);
    expect(() => ufrpe.parseNews(changed(NEWS))).toThrow(StructureError);
    expect(() => ufrpe.parseArticle(changed(NINTH))).toThrow(StructureError);
  });
});

describe("regras comuns", () => {
  it("edição antiga ou vazia só é aceita no começo do ano", () => {
    expect(() => assertEdition(2026, 14, new Date("2027-01-20T12:00:00Z"))).not.toThrow();
    expect(() => assertEdition(2026, 14, new Date("2027-03-02T12:00:00Z"))).toThrow(StructureError);
    expect(() => assertEdition(2027, 0, new Date("2027-02-10T12:00:00Z"))).not.toThrow();
    expect(() => assertEdition(2027, 0, new Date("2027-04-02T12:00:00Z"))).toThrow(StructureError);
    expect(() => assertEdition(2026, 0, new Date("2027-02-10T12:00:00Z"))).toThrow(StructureError);
  });

  it("falha passageira do documento interrompe, para não apagar um prazo conhecido", async () => {
    const http = { ...fakeHttp({}), getPdf: async () => { throw new HttpError("HTTP 503", false); } };
    await expect(readInstructions(http, "https://www.ufmg.br/a.pdf")).rejects.toThrow("503");
  });

  it("documento com cara de lista nominal é reconhecido", () => {
    expect(looksNominal("***.111.222-** ***.333.444-** ***.555.666-**")).toBe(true);
    expect(looksNominal(fixture("ufg-cronograma.txt"))).toBe(false);
  });
});
