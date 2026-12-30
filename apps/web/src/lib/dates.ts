import type { Deadline } from "@fui-chamado/shared";

const TIME_ZONE = "America/Sao_Paulo";
const MINUTE = 60_000;

/** "há 12 min". Relógio do aparelho atrasado não pode gerar "daqui a". */
export function relativeTime(iso: string, now: Date): string {
  const minutes = Math.floor((now.getTime() - Date.parse(iso)) / MINUTE);
  if (minutes < 1) return "agora mesmo";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "há 1 dia" : `há ${days} dias`;
}

/** Data e hora no fuso dos prazos, em formato comparável como texto. */
export function localDateTime(instant: Date): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instant)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/** "2026-03-14" vira "14 de março de 2026". */
export function longDate(date: string): string {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

function weekday(date: string): string {
  return new Intl.DateTimeFormat("pt-BR", { weekday: "long", timeZone: "UTC" }).format(
    new Date(`${date}T12:00:00Z`),
  );
}

export interface DeadlineText {
  kind: "unconfirmed" | "open" | "today" | "past";
  text: string;
}

export function describeDeadline(deadline: Deadline | null, now: Date): DeadlineText {
  // Sem confiança alta, a data não é mostrada: a pessoa poderia perder a matrícula por causa dela.
  if (!deadline || deadline.confidence !== "high") {
    return { kind: "unconfirmed", text: "Prazo não confirmado. Confira no site oficial." };
  }
  const today = localDateTime(now);
  const { date, time } = deadline;
  const isPast = date < today.date || (date === today.date && time !== null && time <= today.time);
  if (isPast) return { kind: "past", text: `Prazo encerrado em ${longDate(date)}` };

  const hour = time ? `, até ${time}` : ". Confira o horário no documento";
  if (date === today.date) return { kind: "today", text: `Prazo termina hoje${hour}` };
  return { kind: "open", text: `Prazo: ${weekday(date)}, ${longDate(date)}${hour}` };
}
