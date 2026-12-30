import type { DetectedCall } from "@fui-chamado/shared";
import * as cheerio from "cheerio";
import { DocumentError, HttpError, StructureError } from "../errors.ts";
import type { Http, Page } from "../http.ts";
import { type CollectedDocument, readPdf, toDocument } from "../pdf.ts";
import { normalize } from "../text.ts";

export interface Context {
  http: Http;
  now: Date;
  /** Quantas chamadas, das mais recentes, detalhar e informar por execução. */
  limit: number;
}

export interface Collected {
  calls: DetectedCall[];
  documents: CollectedDocument[];
}

export interface Adapter {
  hosts: string[];
  collect(context: Context): Promise<Collected>;
}

export interface Link {
  /** Normalizado (ver normalize). Não vai para relatório: pode conter nome de pessoa. */
  text: string;
  url: string;
}

export function readLinks($: cheerio.CheerioAPI, scope: Parameters<cheerio.CheerioAPI>[0], baseUrl: string): Link[] {
  return $(scope)
    .find("a[href]")
    .toArray()
    .flatMap((element) => {
      const url = URL.parse($(element).attr("href")!, baseUrl);
      return url && /^https?:$/.test(url.protocol) ? [{ text: normalize($(element).text()), url: url.href }] : [];
    });
}

export const callTitle = (callNumber: number, edition: number, plus = false) =>
  `${callNumber}ª chamada da lista de espera do Sisu${plus ? "+" : ""} ${edition}`;

/**
 * Impede dois silêncios perigosos: continuar lendo a edição passada depois que a nova começou
 * e tratar como "nenhuma chamada" uma página que mudou. As listas de espera começam em fevereiro;
 * por isso, até março é normal ainda não haver chamada e, a partir dele, a edição tem de ser a do ano.
 */
export function assertEdition(edition: number, callCount: number, now: Date): void {
  const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", dateStyle: "short" })
    .format(now)
    .split("-")
    .map(Number) as [number, number];
  if (edition < year && month >= 3) {
    throw new StructureError(`a página ainda mostra a edição ${edition}; a de ${year} não foi localizada`);
  }
  if (callCount === 0 && !(edition >= year && month <= 3)) {
    throw new StructureError(`nenhuma chamada reconhecida na edição ${edition}`);
  }
}

export interface Instructions {
  text: string;
  url: string;
  document: CollectedDocument | null;
}

/**
 * Lê um documento de instruções (PDF ou página). Documento ausente ou ilegível não esconde a chamada:
 * devolve null e ela sai sem prazo. Falha passageira interrompe a coleta, para não apagar um prazo já conhecido.
 */
export async function readInstructions(http: Http, url: string): Promise<Instructions | null> {
  try {
    if (/\.pdf$/i.test(new URL(url).pathname)) {
      const bytes = await http.getPdf(url);
      return { text: await readPdf(bytes), url, document: toDocument(bytes) };
    }
    return { text: pageText(await http.getHtml(url)), url, document: null };
  } catch (error) {
    if (error instanceof DocumentError || (error instanceof HttpError && error.permanent)) return null;
    throw error;
  }
}

/** Texto visível, com espaço entre blocos para não colar datas vizinhas. */
export function pageText(page: Page): string {
  const $ = cheerio.load(page.html);
  $("script, style, noscript, nav, header, footer").remove();
  $("p, br, li, td, th, div, h1, h2, h3, h4").after(" ");
  const main = $("main");
  return normalize((main.length > 0 ? main : $("body")).text());
}

export function uniqueDocuments(documents: (CollectedDocument | null | undefined)[]): CollectedDocument[] {
  return [...new Map(documents.flatMap((d) => (d ? [[d.sha256, d] as const] : []))).values()];
}
