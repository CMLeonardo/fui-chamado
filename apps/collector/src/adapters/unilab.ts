import type { DetectedCall } from "@fui-chamado/shared";
import * as cheerio from "cheerio";
import { findEndDates, resolveDeadline } from "../deadline.ts";
import { StructureError } from "../errors.ts";
import type { Page } from "../http.ts";
import { normalize } from "../text.ts";
import { type Adapter, assertEdition, callTitle, type Link, readInstructions, readLinks, uniqueDocuments } from "./common.ts";

/**
 * Edição: uma única página reúne todos os editais em blocos recolhíveis, e o título do bloco traz
 * "INGRESSO 2026" ou "EDIÇÃO 2026". Vale o maior ano entre os blocos de lista de espera do Sisu,
 * portanto o bloco de 2027 passa a ser lido assim que for publicado.
 */
const PAGE_URL = "https://unilab.edu.br/editais-pro-reitoria-de-graduacao/";

export interface UnilabCall {
  /** O Sisu+ (segunda etapa) tem numeração própria. */
  series: "sisu" | "sisu-mais";
  edition: number;
  callNumber: number;
  calendarUrl: string | null;
}

export function parsePage(page: Page): { edition: number; calls: UnilabCall[] } {
  const $ = cheerio.load(page.html);
  const sections = $("details")
    .toArray()
    .flatMap((element) => {
      const title = normalize($(element).children("summary").text());
      const plus = /\bsisu ?\+/.test(title);
      if (!/\bsisu\b/.test(title) || /modelo sisu/.test(title) || !(plus || title.includes("lista de espera"))) return [];
      const edition = /(?:ingresso|edicao) (20\d{2})/.exec(title)?.[1];
      if (!edition) throw new StructureError("bloco do Sisu sem edição no título");
      return [{ edition: Number(edition), plus, links: readLinks($, element, page.url) }];
    });
  if (sections.length === 0) throw new StructureError("nenhum bloco de lista de espera do Sisu na página");

  const edition = Math.max(...sections.map((s) => s.edition));
  const calls = sections
    .filter((s) => s.edition === edition)
    .flatMap(({ links, plus }) => parseSection(links, edition, plus ? "sisu-mais" : "sisu"));
  return { edition, calls };
}

function parseSection(links: Link[], edition: number, series: UnilabCall["series"]): UnilabCall[] {
  const relevant = links.filter(({ text }) => !text.includes("chamada regular"));
  const convocations = relevant.filter(({ text }) => /^convoca(cao|dos) para pre-matricula/.test(text));
  const numbers = convocations.map(({ text }) => waitingListNumber(text) ?? 1);
  if (new Set(numbers).size !== numbers.length) throw new StructureError("numeração de chamadas repetida");
  const mentioned = relevant.map(({ text }) => waitingListNumber(text));
  if (mentioned.some((n) => n !== null && !numbers.includes(n))) {
    throw new StructureError("chamada citada na página, mas sem convocação em formato conhecido");
  }
  const calendars = relevant.filter(({ text }) => /^calendario de pre-matricula/.test(text));
  return numbers
    .map((callNumber) => ({
      series,
      edition,
      callNumber,
      calendarUrl: calendars.find(({ text }) => (waitingListNumber(text) ?? 1) === callNumber)?.url ?? null,
    }))
    .sort((a, b) => b.callNumber - a.callNumber);
}

/** "3ª LE", "2ªLE" ou "1ª Lista de Espera"; a 1ª chamada às vezes vem sem número. */
function waitingListNumber(text: string): number | null {
  const match = /(\d+)a ?(?:le\b|lista de espera)/.exec(text);
  return match ? Number(match[1]) : null;
}

export const unilab: Adapter = {
  hosts: ["unilab.edu.br"],
  async collect({ http, now, limit }) {
    const { edition, calls: found } = parsePage(await http.getHtml(PAGE_URL));
    assertEdition(edition, found.length, now);

    const calls: DetectedCall[] = [];
    const documents = [];
    for (const { series, callNumber, calendarUrl } of found.slice(0, limit)) {
      const calendar = calendarUrl ? await readInstructions(http, calendarUrl) : null;
      documents.push(calendar?.document);
      const plus = series === "sisu-mais";
      calls.push({
        externalId: `${edition}-${plus ? "sisu-mais-" : ""}chamada-${callNumber}`,
        edition,
        callNumber,
        title: callTitle(callNumber, edition, plus),
        publishedAt: null,
        deadline: calendar ? resolveDeadline(findEndDates(calendar.text, edition)) : null,
        sourceUrl: PAGE_URL,
        documentUrl: calendarUrl,
        documentSha256: calendar?.document?.sha256 ?? null,
      });
    }
    return { calls, documents: uniqueDocuments(documents) };
  },
};
