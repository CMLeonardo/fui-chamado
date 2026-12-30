import type { Deadline } from "@fui-chamado/shared";
import * as cheerio from "cheerio";
import { type EndDate, findEndDates, parseDate, parseTime, resolveDeadline, toPublishedAt } from "../deadline.ts";
import { StructureError } from "../errors.ts";
import type { Page } from "../http.ts";
import { normalize, safeDecode } from "../text.ts";
import { type Adapter, assertEdition, callTitle, readInstructions, readLinks, uniqueDocuments } from "./common.ts";

/**
 * Edição: sisu.ufg.br/ é sempre a edição corrente (as antigas vão para /2025 etc.) e os arquivos trazem
 * "SISU2026" no nome; vale o maior ano. Em 2027 a mesma página passa a listar arquivos "SISU2027".
 */
const HOME_URL = "https://sisu.ufg.br/";

export interface UfgHome {
  edition: number;
  /** A 1ª chamada é a regular; as da lista de espera começam na 2ª. */
  calls: { callNumber: number; publishedOn: string | null }[];
  /** Cronogramas em PDF, um por conjunto de câmpus. */
  scheduleUrls: string[];
}

export function parseHome(page: Page): UfgHome {
  const links = readLinks(cheerio.load(page.html), "body", page.url).map((link) => ({
    ...link,
    file: normalize(safeDecode(new URL(link.url).pathname.split("/").at(-1)!)),
  }));
  const editions = links.flatMap(({ file }) => /sisu(20\d{2})/.exec(file)?.[1] ?? []).map(Number);
  if (editions.length === 0) throw new StructureError("edição não identificada na página");
  const edition = Math.max(...editions);

  const calls = new Map<number, string | null>();
  for (const { file } of links) {
    const match = /^(?:(\d{4})_(\d{2})_(\d{2})[a-z]?_)?sisu(\d{4})_ufg_aprovados_na_(\d+)a_chamada(?:_re(?:processado|tificado|tificada))?\.pdf$/.exec(file);
    if (!match || Number(match[4]) !== edition) continue;
    const date = match[1] ? (parseDate(`${match[3]}/${match[2]}/${match[1]}`, 0)?.date ?? null) : null;
    const callNumber = Number(match[5]);
    const known = calls.get(callNumber);
    calls.set(callNumber, known && date ? (known < date ? known : date) : (known ?? date));
  }

  // Se a página fala de uma chamada que não reconhecemos, o padrão dos arquivos mudou.
  const mentioned = links.flatMap(({ text }) =>
    [...text.matchAll(/aprovad[^.]*? em (?:\d+a e )?(\d+)a chamada/g)].map((m) => Number(m[1])),
  );
  if (mentioned.some((n) => n > 1 && !calls.has(n))) {
    throw new StructureError("chamada citada na página, mas sem lista em formato conhecido");
  }

  const scheduleUrls = links
    .filter(({ text, file }) => /^anexo ii\b.*cronograma/.test(text) && file.endsWith(".pdf"))
    .map(({ url }) => url);
  return {
    edition,
    calls: [...calls]
      .map(([callNumber, publishedOn]) => ({ callNumber, publishedOn }))
      .sort((a, b) => b.callNumber - a.callNumber),
    scheduleUrls: [...new Set(scheduleUrls)],
  };
}

/** O cronograma é uma tabela "datas -> eventos": cada linha que começa com data abre um bloco. */
export function parseSchedule(text: string, callNumber: number, edition: number): EndDate[] {
  const blocks = text.split(/\n(?=\s*\d{1,2}\/\d{1,2}(?:\/\d{4})?(?:\s|,))/);
  return blocks.flatMap((block) => {
    const normalized = normalize(block);
    const header = /^[\d/\s,ae]+(?=\s)/.exec(normalized)?.[0].trim() ?? "";
    const event = normalized
      .slice(header.length)
      .split(/(?=prazo para |publicacao |periodo de |analise )/)
      .find((e) => e.startsWith("prazo para") && !e.includes("recurso") && e.includes(`aprovados(as) em ${callNumber}a chamada`));
    if (!event) return [];
    const end = findEndDates(header, edition).at(-1);
    const time = /ate as\s*(\d{1,2}\s*(?:h|:)\w*)/.exec(event);
    return end ? [{ ...end, time: time ? parseTime(time[1]!) : null }] : [];
  });
}

export const ufg: Adapter = {
  hosts: ["ufg.br"],
  async collect({ http, now, limit }) {
    const page = await http.getHtml(HOME_URL);
    const home = parseHome(page);
    assertEdition(home.edition, home.calls.length, now);

    const recent = home.calls.slice(0, limit);
    const schedules = [];
    if (recent.length > 0) {
      for (const url of home.scheduleUrls.slice(0, 3)) schedules.push(await readInstructions(http, url));
    }
    const readable = schedules.filter((s) => s !== null);
    const complete = schedules.length > 0 && readable.length === home.scheduleUrls.length;

    return {
      calls: recent.map(({ callNumber, publishedOn }) => {
        // Todos os câmpus precisam concordar; se divergirem ou faltar um cronograma, o prazo sai como "low".
        const ends = readable.map((s) => parseSchedule(s.text, callNumber, home.edition));
        let deadline: Deadline | null = resolveDeadline(ends.flat(), publishedOn);
        if (deadline && (!complete || ends.some((e) => e.length === 0))) deadline = { ...deadline, confidence: "low" };
        return {
          externalId: `${home.edition}-chamada-${callNumber}`,
          edition: home.edition,
          callNumber,
          title: callTitle(callNumber, home.edition),
          publishedAt: toPublishedAt(publishedOn),
          deadline,
          sourceUrl: HOME_URL,
          documentUrl: readable[0]?.url ?? null,
          documentSha256: readable[0]?.document?.sha256 ?? null,
        };
      }),
      documents: uniqueDocuments([readable[0]?.document]),
    };
  },
};
