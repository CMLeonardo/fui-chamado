import { readFileSync } from "node:fs";
import { HttpError } from "../src/errors.ts";
import type { Http, Page } from "../src/http.ts";

export const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
export const page = (url: string, name: string): Page => ({ url, html: fixture(name) });

/** Rede de mentira: endereço fora da tabela responde como 404. */
export function fakeHttp(pages: Record<string, string>): Http & { requested: string[] } {
  const requested: string[] = [];
  return {
    requested,
    async getHtml(url) {
      requested.push(url);
      const html = pages[url];
      if (html === undefined) throw new HttpError("HTTP 404", true);
      return { url, html };
    },
    async getPdf(url) {
      requested.push(url);
      throw new HttpError("HTTP 404", true);
    },
  };
}
