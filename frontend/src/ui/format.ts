/** Numbers, amounts of money and dates, written the same way everywhere. */

const ZONE = "America/Toronto";
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const num = (value: number) => value.toLocaleString("en-US");

/** One decimal under ten: a small amount must not look like nothing. */
export const amount = (value: number) =>
  num(value < 9.95 ? Math.round(value * 10) / 10 : Math.round(value));

export const usd = (value: number) =>
  "$" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const some = (count: number, one: string, many = one + "s") =>
  `${num(count)} ${count === 1 ? one : many}`;

/** With a capital letter, as at the start of a line. */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "Nibi and Mistral", "Nibi, Mistral and Claude", "4 sources" */
export const listed = (names: string[]) =>
  names.length > 3 ? `${names.length} sources` : names.join(", ").replace(/, ([^,]*)$/, " and $1");

/** One unit: "12 min", "2 h", "3 d" */
export function span(seconds: number): string {
  if (seconds < MINUTE) return `${Math.max(0, Math.round(seconds))} s`;
  if (seconds < HOUR) return `${Math.floor(seconds / MINUTE)} min`;
  if (seconds < DAY) return `${Math.floor(seconds / HOUR)} h`;
  return `${Math.floor(seconds / DAY)} d`;
}

/** With the minutes: "1 h 05" */
export function exactly(seconds: number): string {
  const minutes = Math.floor((seconds % HOUR) / MINUTE);
  if (seconds < HOUR || seconds >= DAY || !minutes) return span(seconds);
  return `${Math.floor(seconds / HOUR)} h ${String(minutes).padStart(2, "0")}`;
}

// Making a formatter is slow, using it is not.
const formatters = new Map<string, Intl.DateTimeFormat>();

function format(at: number, name: string, options: Intl.DateTimeFormatOptions): string {
  let formatter = formatters.get(name);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, ...options });
    formatters.set(name, formatter);
  }
  return formatter.format(at * 1000);
}

/** "Dec 21" */
export const date = (at: number) => format(at, "date", { month: "short", day: "numeric" });

/** "2026-12-21", where the user lives. */
export const isoDay = (at: number) =>
  new Date(at * 1000).toLocaleDateString("en-CA", { timeZone: ZONE });

/** "03:12" */
export const clock = (at: number) =>
  format(at, "clock", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** "Thu" */
export const weekday = (at: number) => format(at, "weekday", { weekday: "short" });

/** "Aug" */
export const month = (at: number) => format(at, "month", { month: "short" });

/** "Today", "Yesterday", "Dec 21" */
export function day(at: number, now: number): string {
  if (date(at) === date(now) && now - at < 2 * DAY) return "Today";
  if (date(at) === date(now - DAY) && now - at < 3 * DAY) return "Yesterday";
  return date(at);
}

/** "Today, 03:12" */
export const moment = (at: number, now: number) => `${day(at, now)}, ${clock(at)}`;

/** "12 min ago", "yesterday", "Dec 21" */
export function ago(at: number, now: number): string {
  const seconds = now - at;
  if (seconds < MINUTE) return "just now";
  if (seconds < DAY) return `${span(seconds)} ago`;
  const name = day(at, now);
  return name === "Yesterday" ? "yesterday" : name;
}

/** In hours up to three days: "31 h ago" says better than "yesterday" that a backup is late. */
export function hoursAgo(at: number, now: number): string {
  const seconds = now - at;
  if (seconds < DAY || seconds >= 3 * DAY) return ago(at, now);
  return `${Math.floor(seconds / HOUR)} h ago`;
}

/** "2026-12" is "December", and "December 2025" one year later. */
export function monthName(id: string, now: number): string {
  const [year = 0, number = 1] = id.split("-").map(Number);
  const name = new Date(Date.UTC(year, number - 1, 15)).toLocaleString("en-US", {
    month: "long",
    timeZone: "UTC",
  });
  return year === new Date(now * 1000).getUTCFullYear() ? name : `${name} ${year}`;
}
