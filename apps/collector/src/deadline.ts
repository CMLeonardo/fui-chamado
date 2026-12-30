import type { Deadline } from "@fui-chamado/shared";
import { normalize } from "./text.ts";

const MONTHS = [
  "janeiro", "fevereiro", "marco", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

const DATE = String.raw`(?:\d{1,2}\s?/\s?\d{1,2}(?:\s?/\s?(?:\d{4}|\d{2})\b)?|\d{1,2}o?\s+de\s+(?:${MONTHS.join("|")})(?:\s+de\s+\d{4})?)`;
const TIME = String.raw`\d{1,2}\s*(?:h(?:oras?)?|:)(?:\s*e)?(?:\s*\d{2}(?!\s?/)\s*(?:h(?:oras?)?\b|min(?:utos?)?\b)?)?`;
/** "as 23 horas e 59 minutos (horário oficial de Brasília) do dia " */
const BEFORE_DATE = String.raw`(?:as\s*(?<t1>${TIME})\s*(?:\([^)]{0,60}\)\s*)?,?\s*)?(?:d?o\s+)?(?:dia\s+)?`;
const AFTER_DATE = String.raw`(?:\s*,?\s*(?:ate\s+)?as\s*(?<t2>${TIME}))?`;

/** "até ... <data>" */
const UNTIL = new RegExp(String.raw`\bate\s+(?:o\s+)?${BEFORE_DATE}(?<end>${DATE})(?!\d)${AFTER_DATE}`, "g");
/** "<início> a <fim>", "5 a 7/09", "16/03 e 17/03", "das 8h do dia X às 23:59h do dia Y" */
const RANGE = new RegExp(
  String.raw`(?<![\d/])(?<start>${DATE}|\d{1,2})\s*(?:a|as|e|ate)\s+${BEFORE_DATE}(?<end>${DATE})(?!\d)${AFTER_DATE}`,
  "g",
);
const RANGE_WITH_TIME = new RegExp(
  String.raw`(?<![\d/])(?<start>${DATE})\s*,?\s*(?=as\s*\d)${BEFORE_DATE}(?<end>${DATE})(?!\d)${AFTER_DATE}`,
  "g",
);

export interface EndDate {
  date: string;
  time: string | null;
  /** O documento traz o ano, sem precisar supor. */
  explicitYear: boolean;
  /** Texto normalizado anterior, para o adaptador saber do que se trata o prazo. */
  before: string;
}

/** Datas finais de prazo no texto. Datas soltas ("divulgação em 11/09") não entram. */
export function findEndDates(rawText: string, defaultYear: number): EndDate[] {
  const text = normalize(rawText);
  const found = new Map<number, EndDate>();
  for (const pattern of [UNTIL, RANGE_WITH_TIME, RANGE]) {
    for (const match of text.matchAll(pattern)) {
      const groups = match.groups!;
      const endText = groups.end!;
      const position = match.index + match[0].lastIndexOf(endText);
      const end = parseDate(endText, defaultYear);
      if (!end || found.has(position)) continue;
      const start = groups.start?.match(/\D/) ? parseDate(groups.start, Number(end.date.slice(0, 4))) : null;
      if (start && start.date > end.date) continue;
      const timeText = groups.t1 ?? groups.t2;
      found.set(position, {
        ...end,
        time: timeText ? parseTime(timeText) : null,
        before: text.slice(Math.max(0, match.index - 250), match.index),
      });
    }
  }
  return [...found].sort(([a], [b]) => a - b).map(([, value]) => value);
}

/**
 * Reduz as menções ao mesmo prazo a uma só. "high" exige ano escrito, uma única data, uma única hora
 * e coerência com a publicação; em divergência fica a data mais próxima, como "low".
 */
export function resolveDeadline(ends: EndDate[], publishedOn: string | null = null): Deadline | null {
  if (ends.length === 0) return null;
  const dates = [...new Set(ends.map((e) => e.date))].sort();
  const date = dates[0]!;
  const times = [...new Set(ends.filter((e) => e.date === date && e.time).map((e) => e.time!))];
  const plausible = publishedOn === null || (date >= publishedOn && daysBetween(publishedOn, date) <= 45);
  const certain = dates.length === 1 && times.length <= 1 && ends.some((e) => e.explicitYear) && plausible;
  return { date, time: times.length === 1 ? times[0]! : null, confidence: certain ? "high" : "low" };
}

export function parseDate(raw: string, defaultYear: number): { date: string; explicitYear: boolean } | null {
  const text = normalize(raw);
  const numeric = /^(\d{1,2})\s?\/\s?(\d{1,2})(?:\s?\/\s?(\d{2,4}))?$/.exec(text);
  const written = /^(\d{1,2})o? de ([a-z]+)(?: de (\d{4}))?$/.exec(text);
  const parts = numeric ?? written;
  if (!parts) return null;
  const day = Number(parts[1]);
  const month = numeric ? Number(parts[2]) : MONTHS.indexOf(parts[2]!) + 1;
  const yearText = parts[3];
  const year = yearText ? Number(yearText.length === 2 ? `20${yearText}` : yearText) : defaultYear;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 2020 || year > 2100 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return { date: date.toISOString().slice(0, 10), explicitYear: yearText !== undefined };
}

export function parseTime(raw: string): string | null {
  const match = /^(\d{1,2})\s*(?:h(?:oras?)?|:)(?:\s*e)?(?:\s*(\d{2}))?/.exec(normalize(raw));
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (hour > 23 || minute > 59) return null;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** "04/09/2026" na página vira data e hora de São Paulo (o país não adota horário de verão desde 2019). */
export function toPublishedAt(date: string | null): string | null {
  return date ? `${date}T00:00:00-03:00` : null;
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000;
}
