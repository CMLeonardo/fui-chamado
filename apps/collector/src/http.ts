import { setTimeout as sleep } from "node:timers/promises";
import { HttpError } from "./errors.ts";
import { isAllowedByRobots } from "./robots.ts";

export const USER_AGENT = "FuiChamadoBot/0.1 (coletor de chamadas publicas do Sisu)";
const MB = 1024 * 1024;

export interface HttpOptions {
  /** Domínios da universidade; subdomínios também valem. */
  allowedHosts: string[];
  minDelayMs?: number;
  timeoutMs?: number;
  retries?: number;
  maxHtmlBytes?: number;
  maxPdfBytes?: number;
  /** Só os testes desligam, para usar um servidor local. */
  forceHttps?: boolean;
}

export interface Page {
  url: string;
  html: string;
}

export interface Http {
  getHtml(url: string): Promise<Page>;
  getPdf(url: string): Promise<Uint8Array>;
}

export class HttpClient implements Http {
  private readonly options: Required<HttpOptions>;
  private readonly robots = new Map<string, Promise<string | null>>();
  private queue: Promise<unknown> = Promise.resolve();
  private nextRequestAt = 0;

  constructor(options: HttpOptions) {
    this.options = {
      minDelayMs: 2500,
      timeoutMs: 30_000,
      retries: 2,
      maxHtmlBytes: 5 * MB,
      maxPdfBytes: 20 * MB,
      forceHttps: true,
      ...options,
    };
  }

  async getHtml(url: string): Promise<Page> {
    const { body, contentType, finalUrl } = await this.get(url, this.options.maxHtmlBytes);
    if (!/text\/html|application\/xhtml/i.test(contentType)) {
      throw new HttpError(`conteúdo não é HTML em ${describe(finalUrl)}`, true);
    }
    return { url: finalUrl.href, html: decode(body, contentType) };
  }

  async getPdf(url: string): Promise<Uint8Array> {
    const { body, finalUrl } = await this.get(url, this.options.maxPdfBytes);
    if (new TextDecoder("latin1").decode(body.subarray(0, 5)) !== "%PDF-") {
      throw new HttpError(`conteúdo não é PDF em ${describe(finalUrl)}`, true);
    }
    return body;
  }

  private async get(url: string, maxBytes: number) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.follow(url, maxBytes, true);
      } catch (error) {
        const known =
          error instanceof HttpError ? error : new HttpError(`falha de rede em ${describe(this.parse(url))}`, false);
        if (known.permanent || attempt >= this.options.retries) throw known;
        await sleep(this.options.minDelayMs * 2 ** attempt);
      }
    }
  }

  private async follow(startUrl: string, maxBytes: number, checkRobots: boolean) {
    let url = this.parse(startUrl);
    for (let hop = 0; hop <= 5; hop++) {
      if (checkRobots) await this.assertRobots(url);
      const response = await this.request(url);
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location) {
        await response.body?.cancel();
        url = this.parse(location, url);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        const transient = response.status >= 500 || response.status === 429 || response.status === 408;
        throw new HttpError(`HTTP ${response.status} em ${describe(url)}`, !transient);
      }
      return {
        body: await readLimited(response, maxBytes, url),
        contentType: response.headers.get("content-type") ?? "",
        finalUrl: url,
      };
    }
    throw new HttpError(`redirecionamentos demais em ${describe(url)}`, true);
  }

  /** Uma requisição por vez, com intervalo mínimo entre elas. */
  private request(url: URL): Promise<Response> {
    const run = this.queue.then(async () => {
      await sleep(Math.max(0, this.nextRequestAt - Date.now()));
      try {
        return await fetch(url, {
          redirect: "manual",
          headers: { "user-agent": USER_AGENT, "accept-language": "pt-BR" },
          signal: AbortSignal.timeout(this.options.timeoutMs),
        });
      } finally {
        this.nextRequestAt = Date.now() + this.options.minDelayMs;
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private parse(raw: string, base?: URL): URL {
    const url = URL.parse(raw, base);
    if (!url || !/^https?:$/.test(url.protocol)) throw new HttpError("endereço inválido", true);
    const allowed = this.options.allowedHosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
    if (!allowed || url.username || url.password) {
      throw new HttpError(`endereço fora do domínio da universidade: ${url.hostname}`, true);
    }
    if (this.options.forceHttps) url.protocol = "https:";
    return url;
  }

  private async assertRobots(url: URL): Promise<void> {
    let rules = this.robots.get(url.origin);
    if (!rules) {
      rules = this.fetchRobots(url.origin);
      // Uma falha passageira não pode ficar guardada: a retentativa precisa consultar de novo.
      rules.catch(() => this.robots.delete(url.origin));
      this.robots.set(url.origin, rules);
    }
    const text = await rules;
    if (text !== null && !isAllowedByRobots(text, url.pathname + url.search)) {
      throw new HttpError(`robots.txt não permite acessar ${describe(url)}`, true);
    }
  }

  /** RFC 9309: resposta 4xx significa "sem regras"; 5xx ou falha de rede impede o acesso. */
  private async fetchRobots(origin: string): Promise<string | null> {
    try {
      const { body } = await this.follow(`${origin}/robots.txt`, 512 * 1024, false);
      return new TextDecoder().decode(body);
    } catch (error) {
      if (error instanceof HttpError && error.permanent && error.message.startsWith("HTTP 4")) return null;
      throw error;
    }
  }
}

async function readLimited(response: Response, maxBytes: number, url: URL): Promise<Uint8Array> {
  const tooBig = () => new HttpError(`resposta acima do limite de tamanho em ${describe(url)}`, true);
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) {
    await response.body?.cancel();
    throw tooBig();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Conta os bytes já descomprimidos.
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw tooBig();
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function decode(body: Uint8Array, contentType: string): string {
  const charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/** Sem a query, que não ajuda no diagnóstico. */
function describe(url: URL): string {
  return `${url.hostname}${url.pathname}`.slice(0, 250);
}
