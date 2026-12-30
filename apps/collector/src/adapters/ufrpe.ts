import type { DetectedCall } from "@fui-chamado/shared";
import * as cheerio from "cheerio";
import { findEndDates, parseDate, resolveDeadline, toPublishedAt } from "../deadline.ts";
import { StructureError } from "../errors.ts";
import type { Page } from "../http.ts";
import { normalize, safeDecode } from "../text.ts";
import { type Adapter, assertEdition, callTitle, pageText, readLinks } from "./common.ts";

/**
 * Cada chamada sai como notícia. Nenhuma página basta sozinha: a de notícias do Sisu omitiu a 3ª e a 6ª
 * chamadas de 2026, e a de notícias gerais só guarda as últimas semanas. Lemos as duas.
 *
 * Edição: a Central do Sisu aponta para "notícias-sisu-AAAA" (vale o maior ano) e o título de cada notícia
 * traz o ano. Uma notícia de 2027 já troca a edição, mesmo antes de a página "notícias-sisu-2027" existir.
 */
const HOME_URL = "https://ufrpe.br/central-do-sisu/";
const LATEST_NEWS_URL = "https://ufrpe.br/not%C3%ADcias/";

const ORDINALS = ["primeira", "segunda", "terceira", "quarta", "quinta", "sexta", "setima", "oitava", "nona", "decima"];

export interface UfrpeCall {
  series: "sisu" | "sisu-mais";
  edition: number;
  callNumber: number;
}

export function parseHome(page: Page): { edition: number; url: string } {
  const pages = readLinks(cheerio.load(page.html), "body", page.url).flatMap(({ url }) => {
    const match = /\/noticias-sisu-(\d{4})\/?$/.exec(normalize(safeDecode(new URL(url).pathname)));
    return match ? [{ edition: Number(match[1]), url }] : [];
  });
  const latest = pages.sort((a, b) => b.edition - a.edition)[0];
  if (!latest) throw new StructureError("Central do Sisu sem link para as notícias da edição");
  return latest;
}

/** Endereços das notícias de convocação. O endereço não distingue Sisu de Sisu+; o título da notícia, sim. */
export function parseNews(page: Page): { edition: number; url: string }[] {
  const articles = readLinks(cheerio.load(page.html), "body", page.url)
    .map(({ url }) => ({ url, slug: normalize(safeDecode(new URL(url).pathname)) }))
    .filter(({ slug }) => /\/noticias\/[^/]+/.test(slug));
  if (articles.length === 0) throw new StructureError("página de notícias sem itens");
  return articles.flatMap(({ url, slug }) => {
    if (!slug.includes("aprovad") || !slug.includes("lista-de-espera") || !slug.includes("sisu")) return [];
    const edition = /-(20\d{2})\/?$/.exec(slug)?.[1];
    if (!edition) throw new StructureError("notícia de convocação sem edição no endereço");
    return [{ edition: Number(edition), url: canonical(url) }];
  });
}

/** Parte dos links oficiais aponta para o servidor de homologação, que tem as mesmas notícias. */
function canonical(url: string): string {
  const { pathname } = new URL(url);
  return `https://ufrpe.br${encodeURI(safeDecode(pathname))}`;
}

export function parseArticle(page: Page): UfrpeCall & { publishedOn: string | null; deadline: DetectedCall["deadline"] } {
  const title = normalize(cheerio.load(page.html)("h1").first().text());
  const match = /aprovados\(as\) na (.+?) (?:chamada da )?lista de espera (?:do )?sisu ?(\+?) ?(20\d{2})/.exec(title);
  const callNumber = match ? parseOrdinal(match[1]!) : null;
  if (!match || callNumber === null) throw new StructureError("título da notícia de convocação não reconhecido");
  const edition = Number(match[3]);

  const text = pageText(page);
  const published = /publicado em (\d{2}\/\d{2}\/\d{4})/.exec(text)?.[1];
  const publishedOn = published ? (parseDate(published, 0)?.date ?? null) : null;
  const submission = findEndDates(text, edition).filter(({ before }) => /prazo para o envio da documentacao[^.]*$/.test(before));
  let deadline = resolveDeadline(submission, publishedOn);
  // Já houve notícia da 5ª chamada cujo texto falava da 4ª: pode ser só um engano ou um prazo copiado.
  const cited = /convocacao da (.+?) chamada da lista de espera/.exec(text)?.[1];
  if (deadline && (!cited || parseOrdinal(cited) !== callNumber)) deadline = { ...deadline, confidence: "low" };

  return { series: match[2] ? "sisu-mais" : "sisu", edition, callNumber, publishedOn, deadline };
}

function parseOrdinal(text: string): number | null {
  const digits = /^(\d{1,2})a?$/.exec(text);
  if (digits) return Number(digits[1]);
  const words = text.split(/[ -]/);
  const tens = words.length === 2 && words[0] === "decima" ? 10 : 0;
  const unit = ORDINALS.indexOf(words.at(-1)!) + 1;
  return unit === 0 || words.length > (tens ? 2 : 1) ? null : tens + unit;
}

export const ufrpe: Adapter = {
  hosts: ["ufrpe.br"],
  async collect({ http, now, limit }) {
    const home = parseHome(await http.getHtml(HOME_URL));
    const articles = [
      ...parseNews(await http.getHtml(LATEST_NEWS_URL)),
      ...parseNews(await http.getHtml(home.url)),
    ];
    const edition = Math.max(home.edition, ...articles.map((a) => a.edition));
    const urls = [...new Set(articles.filter((a) => a.edition === edition).map((a) => a.url))];
    assertEdition(edition, urls.length, now);

    const calls = new Map<string, DetectedCall>();
    for (const url of urls.slice(0, limit)) {
      const article = parseArticle(await http.getHtml(url));
      if (article.edition !== edition) throw new StructureError("edição do título difere da do endereço da notícia");
      const plus = article.series === "sisu-mais";
      const externalId = `${edition}-${plus ? "sisu-mais-" : ""}chamada-${article.callNumber}`;
      if (calls.has(externalId)) throw new StructureError("duas notícias diferentes para a mesma chamada");
      calls.set(externalId, {
        externalId,
        edition,
        callNumber: article.callNumber,
        title: callTitle(article.callNumber, edition, plus),
        publishedAt: toPublishedAt(article.publishedOn),
        deadline: article.deadline,
        sourceUrl: url,
        documentUrl: null,
        documentSha256: null,
      });
    }
    return { calls: [...calls.values()], documents: [] };
  },
};
