import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

interface HeaderRule {
  path: RegExp;
  headers: [string, string][];
}

/** Lê o formato _headers do Cloudflare: caminho na margem, cabeçalhos recuados, "*" como curinga. */
function parseHeaders(source: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) {
      const colon = line.indexOf(":");
      rules.at(-1)?.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
    } else {
      const pattern = line.trim().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*");
      rules.push({ path: new RegExp(`^${pattern}$`), headers: [] });
    }
  }
  return rules;
}

/** Site compilado no Node, com o mesmo comportamento dos assets do Cloudflare. */
export function createSite(root: string): Hono {
  const read = (name: string) => (existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "");
  const rules = parseHeaders(read("_headers"));
  const notFoundPage = read("404.html") || "Não encontrado.";

  const site = new Hono();
  site.use(async (c, next) => {
    await next();
    // Padrão do Cloudflare. Sem isso, o navegador mostra a página antiga depois de uma atualização.
    c.res.headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    for (const rule of rules) {
      if (rule.path.test(c.req.path)) for (const [name, value] of rule.headers) c.res.headers.set(name, value);
    }
  });
  site.notFound((c) => c.html(notFoundPage, 404));
  site.all("/:file{_headers|_redirects}", (c) => c.notFound());
  // serveStatic recusa "..", barra invertida e caminhos com escape (%2e%2e).
  site.use(serveStatic({ root }));
  return site;
}
