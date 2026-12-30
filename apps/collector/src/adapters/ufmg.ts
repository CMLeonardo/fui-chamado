import type { DetectedCall } from "@fui-chamado/shared";
import * as cheerio from "cheerio";
import { findEndDates, parseDate, resolveDeadline, toPublishedAt } from "../deadline.ts";
import { StructureError } from "../errors.ts";
import type { Page } from "../http.ts";
import { normalize } from "../text.ts";
import { type Adapter, assertEdition, callTitle, readInstructions, readLinks, uniqueDocuments } from "./common.ts";

/**
 * Edição: a página inicial aponta para "lista-de-espera-sisu-ufmg-AAAA"; vale o maior ano encontrado.
 * Quando a UFMG trocar o link para 2027, o coletor passa a ler 2027 sem mudança de código.
 */
const HOME_URL = "https://www.ufmg.br/sisu/";

export interface UfmgCallLink {
  callNumber: number;
  url: string;
}

export function parseHome(page: Page): { edition: number; url: string } {
  const lists = readLinks(cheerio.load(page.html), "body", page.url).flatMap(({ url }) => {
    const match = /\/lista-de-espera-sisu-ufmg-(\d{4})\/?$/.exec(new URL(url).pathname);
    return match ? [{ edition: Number(match[1]), url }] : [];
  });
  const latest = lists.sort((a, b) => b.edition - a.edition)[0];
  if (!latest) throw new StructureError("página inicial sem link para a lista de espera");
  return latest;
}

export function parseList(page: Page, edition: number): UfmgCallLink[] {
  const $ = cheerio.load(page.html);
  const heading = normalize($("main h2").first().text());
  if (!heading.includes("lista de espera") || !heading.includes(String(edition))) {
    throw new StructureError("título da lista de espera não reconhecido");
  }
  const calls = new Map<number, string>();
  for (const { text, url } of readLinks($, "main", page.url)) {
    if (!text.includes("chamada")) continue;
    const match = /^(\d{1,3})a chamada da lista de espera/.exec(text);
    if (!match || !url.includes(String(edition))) throw new StructureError("link de chamada em formato desconhecido");
    if (!calls.has(Number(match[1]))) calls.set(Number(match[1]), url);
  }
  return [...calls].map(([callNumber, url]) => ({ callNumber, url })).sort((a, b) => b.callNumber - a.callNumber);
}

export function parseCallPage(page: Page, callNumber: number): { publishedOn: string | null; instructionsUrl: string | null } {
  const $ = cheerio.load(page.html);
  if (!normalize($("main h2").first().text()).startsWith(`${callNumber}a chamada`)) {
    throw new StructureError(`página da ${callNumber}ª chamada não reconhecida`);
  }
  const stats = /publicado em: (\d{2}\/\d{2}\/\d{4})/.exec(normalize($("main .stats").first().text()));
  // Na 5ª chamada de 2026 o "I" ficou fora do link.
  const instructions = readLinks($, "main", page.url).find(({ text }) => /nstrucoes (para|aos) (os )?candidatos convocados/.test(text));
  return {
    publishedOn: stats ? (parseDate(stats[1]!, 0)?.date ?? null) : null,
    instructionsUrl: instructions?.url ?? null,
  };
}

export function parseInstructions(text: string, edition: number, publishedOn: string | null) {
  const registration = findEndDates(text, edition).filter(({ before }) => /registro academico[^.]{0,80}$/.test(before));
  return resolveDeadline(registration, publishedOn);
}

export const ufmg: Adapter = {
  hosts: ["ufmg.br"],
  async collect({ http, now, limit }) {
    const list = parseHome(await http.getHtml(HOME_URL));
    const links = parseList(await http.getHtml(list.url), list.edition);
    assertEdition(list.edition, links.length, now);

    const calls: DetectedCall[] = [];
    const documents = [];
    for (const { callNumber, url } of links.slice(0, limit)) {
      const details = parseCallPage(await http.getHtml(url), callNumber);
      const instructions = details.instructionsUrl ? await readInstructions(http, details.instructionsUrl) : null;
      documents.push(instructions?.document);
      calls.push({
        externalId: `${list.edition}-chamada-${callNumber}`,
        edition: list.edition,
        callNumber,
        title: callTitle(callNumber, list.edition),
        publishedAt: toPublishedAt(details.publishedOn),
        deadline: instructions ? parseInstructions(instructions.text, list.edition, details.publishedOn) : null,
        sourceUrl: url,
        documentUrl: details.instructionsUrl,
        documentSha256: instructions?.document?.sha256 ?? null,
      });
    }
    return { calls, documents: uniqueDocuments(documents) };
  },
};
