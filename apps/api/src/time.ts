export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const isoAfter = (now: Date, ms: number): string => new Date(now.getTime() + ms).toISOString();

const saoPaulo = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
/** "2027-01-14 18:00", comparável com "<deadline_date> <deadline_time>". */
export const localNow = (now: Date): string => saoPaulo.format(now);
