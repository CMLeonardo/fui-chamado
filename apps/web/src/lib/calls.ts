import type { PublicCall } from "@fui-chamado/shared";
import { describeDeadline, localDateTime, longDate } from "./dates.ts";
import { el } from "./dom.ts";
import { safeUrl } from "./url.ts";

const callDay = (call: PublicCall) => localDateTime(new Date(call.publishedAt ?? call.detectedAt)).date;

function externalLink(text: string, url: string): HTMLAnchorElement {
  const link = el("a", "link-out", text, el("span", "sr-only", " (abre em outra aba)"));
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

function callItem(call: PublicCall, acronyms: Record<string, string>, now: Date): HTMLLIElement {
  const acronym = acronyms[call.universityId] ?? call.universityId.toUpperCase();
  const deadline = describeDeadline(call.deadline, now);
  const day = callDay(call);
  const time = el("time", "", longDate(day));
  time.dateTime = day;

  const links = el("p", "call-links");
  const documentUrl = safeUrl(call.documentUrl);
  const sourceUrl = safeUrl(call.sourceUrl);
  if (documentUrl) links.append(externalLink("Abrir a lista oficial", documentUrl));
  if (sourceUrl && sourceUrl !== documentUrl) links.append(externalLink(`Página da ${acronym}`, sourceUrl));

  const deadlineText = el("p", "deadline", deadline.text);
  deadlineText.dataset.kind = deadline.kind;

  return el(
    "li",
    "call",
    el("p", "call-date", call.publishedAt ? "Publicada em " : "Encontrada em ", time),
    el("h3", "", `${acronym}: ${call.title}`),
    deadlineText,
    links,
  );
}

export function renderCalls(list: HTMLElement, calls: PublicCall[], acronyms: Record<string, string>): void {
  const now = new Date();
  list.replaceChildren(...calls.map((call) => callItem(call, acronyms, now)));
}

/** As siglas já estão no HTML gerado; assim não dependem da API. */
export const readAcronyms = (list: HTMLElement): Record<string, string> =>
  JSON.parse(list.dataset.acronyms ?? "{}");
