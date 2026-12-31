import type { AlertView, ServerData } from "../api/types";

/** The words of an alert when it is alone in a title. */
const SHORT: [id: string, words: string][] = [
  ["server:unit:", "1 service down"],
  ["server:storage", "Storage almost full"],
  ["server:memory", "Memory almost full"],
  ["server:backup:late", "Backup late"],
  ["server:backup:failed", "Backup failed"],
  ["server:backup:unknown", "No backup yet"],
  ["server:restart", "Restart needed"],
  ["server:security", "Updates waiting"],
  ["server:automatic", "Updates stopped"],
  ["server:updates", "Updates unknown"],
];

/** "Seen" hides an alert, it does not solve it: the title still counts it. */
export function serverTitle(alerts: AlertView[]) {
  const [first, ...others] = alerts.filter(({ domain }) => domain === "server");
  if (!first) return { short: "All good", long: "All good" };
  const count = others.length + 1;
  if (others.length) return { short: `${count} to fix`, long: `${count} things to fix` };
  const words = SHORT.find(([id]) => first.id.startsWith(id))?.[1] ?? first.title;
  return { short: words, long: words };
}

export const hasAlert = (alerts: AlertView[], id: string) =>
  alerts.some((alert) => alert.id.startsWith(`server:${id}`));

/** The colour of a value that has its alert: the one of the alert, on every page. */
export function toneOf(alerts: AlertView[], ...ids: string[]) {
  const own = alerts.filter(({ id }) => ids.some((one) => id.startsWith(`server:${one}`)));
  if (own.some(({ level }) => level === "problem")) return "tb";
  return own.length ? "tw" : "";
}

export function updatesText({ updates, restart_since }: ServerData, alerts: AlertView[]): string {
  if (restart_since !== null) return "Restart needed";
  if (!updates || hasAlert(alerts, "updates")) return "Unknown";
  if (updates.packages.length) return `${updates.packages.length} waiting`;
  return hasAlert(alerts, "automatic") ? "Stopped" : "Up to date";
}
