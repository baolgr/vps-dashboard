/** What waits for the user, and what could not be read. The two never look the same. */

import type { Dashboard, Reading } from "../api/dashboard";
import type { AlertView, Past } from "../api/types";
import { BUILDINGS, price, type Building, type CityData, type Flag, type Floor } from "../city/city";
import { capital, listed, num, some, span } from "../ui/format";
import { look, sessions } from "./agents";
import { percent, totals, type Title } from "./cluster";
import { spentThisMonth, taskViews } from "./mistral";
import type { PageName } from "./pages";

export const TONE = { problem: "bad", action: "wait" } as const;

const bySeverity = (a: AlertView, b: AlertView) =>
  (a.level === "problem" ? 0 : 1) - (b.level === "problem" ? 0 : 1) || b.started - a.started;

/** One line of the page: an alert, or many of the same kind. */
export interface AlertItem extends AlertView {
  ids: string[];
}

/** Beyond this number, alerts of the same group are told in one line. */
const MANY = 5;

/** "40 jobs of scaling failed": one line, one thing to look at. */
export function gather<Item extends { id: string; group: string; title: string; link: string }>(
  items: Item[],
  kindOf: (item: Item) => string,
): (Item & { ids: string[] })[] {
  const groups = new Map<string, Item[]>();
  for (const item of items.filter(({ group }) => group)) {
    const kind = kindOf(item);
    groups.set(kind, [...(groups.get(kind) ?? []), item]);
  }
  return items.flatMap((item) => {
    const group = (item.group && groups.get(kindOf(item))) || [item];
    if (group.length <= MANY) return [{ ...item, ids: [item.id] }];
    if (item !== group[0]) return []; // told by the line of the first one
    const title = item.group.replace("{}", num(group.length));
    const link = item.link.split("/")[0] ?? "";
    return [{ ...item, title, link, ids: group.map(({ id }) => id) }];
  });
}

const inLines = (alerts: AlertView[]): AlertItem[] =>
  gather(alerts.sort(bySeverity), ({ domain, level, group }) => `${domain} ${level} ${group}`);

/** The part of its page that an alert is about, when it is not one of its rows. */
const PARTS: [id: string, part: string][] = [
  ["cluster:failed:", "failed"],
  ["mistral:freeze", "pause"],
  ["server:storage", "usage"],
  ["server:memory", "usage"],
  ["server:backup", "backup"],
  ["server:", "updates"],
];

/** Where the page says more about an alert: "cluster/4812", or "server/updates". */
export function placeOf({ id, link }: Pick<AlertView, "id" | "link">): string {
  if (link.includes("/")) return link;
  const [, budget] = /^cluster:(?:budget|expiry):(.+)$/.exec(id) ?? [];
  if (budget) return `${link}/${encodeURIComponent(budget)}`;
  const part = PARTS.find(([start]) => id.startsWith(start))?.[1];
  return part ? `${link}/${part}` : link;
}

/** The same once it has ended: the server has a list of its past errors. */
export const pastPlaceOf = (past: Past) =>
  past.domain === "server" && past.level === "problem" ? "server/errors" : placeOf(past);

/** Alerts to show: problems first, then the newest. */
export const waiting = (d: Dashboard, page?: PageName): AlertItem[] =>
  inLines(d.alerts.filter((alert) => !alert.seen && (!page || alert.domain === page)));

export const seen = (d: Dashboard): AlertItem[] => inLines(d.alerts.filter(({ seen }) => seen));

export interface Silence {
  name: string;
  since: number | null;
  link: string;
  page: Building;
}

const isLost = (reading: Reading<unknown>) => reading.state !== "fresh";

/** The moment that the values of a source tell: now, or its last answer when it is silent. */
export const knownAt = (d: Dashboard, reading: Reading<unknown> | undefined) =>
  reading?.at && (d.offline || isLost(reading)) ? Math.min(reading.at, d.now) : d.now;

/** What does not answer. There is nothing to do: it is told, and it is not counted. */
export function silences(d: Dashboard): Silence[] {
  const found: Silence[] = [];
  const add = (page: Building, name: string, reading: Reading<unknown>) => {
    if (isLost(reading)) found.push({ name, since: reading.at, link: page, page });
  };
  add("cluster", "Cluster", d.cluster);
  if (!isLost(d.cluster)) {
    for (const host of d.cluster.data?.hosts ?? []) {
      if (host.state !== "silent") continue;
      const link = `cluster/${encodeURIComponent(host.id)}`;
      found.push({ name: host.name, since: host.since, link, page: "cluster" });
    }
  }
  add("mistral", "Mistral", d.mistral);
  for (const [name, reading] of Object.entries(d.agents)) {
    add("agents", reading.data?.type ?? capital(name), reading);
  }
  add("server", "Server", d.server);
  return found;
}

/** The values of this page are old: the lights go out, the figures turn grey. */
export function isDark(d: Dashboard, building: Building): boolean {
  if (d.offline) return true;
  if (building === "agents") return Object.values(d.agents).every(isLost);
  if (isLost(d[building])) return true;
  const hosts = building === "cluster" ? (d.cluster.data?.hosts ?? []) : [];
  return hosts.length > 0 && hosts.every((host) => host.state !== "ok");
}

const age = (d: Dashboard, at: number | null) => (at === null ? "" : span(d.now - at));

/** The title and the line under it when a page has only old values. */
export function darkTitle(
  d: Dashboard,
  building: Building,
): Title & { lead: string; flag: Flag } {
  const same = (words: string, lead: string, flag: Flag = "old") => ({
    short: words,
    long: words,
    lead,
    flag,
  });
  if (d.offline) {
    return same(d.refused ? "Not allowed" : "No connection", "Last known values");
  }
  if (building === "cluster" && !isLost(d.cluster)) {
    const hosts = d.cluster.data?.hosts ?? [];
    const host = hosts.find(({ state }) => state === "expired") ?? hosts[0];
    if (host) {
      const since = age(d, host.since);
      const lead = `${host.name}, values from ${age(d, host.lost_at ?? host.since)} ago`;
      // Only this one asks something from the user, until they have seen it.
      if (host.state === "expired") {
        const asks = waiting(d, "cluster").some(({ ids }) => ids.includes(`cluster:${host.id}`));
        return same("Session expired", lead, asks ? "wait" : "old");
      }
      return same(`No answer for ${since}`, lead);
    }
  }
  const readings = building === "agents" ? Object.values(d.agents) : [d[building]];
  const reading = readings.find(({ at }) => at !== null) ?? readings[0];
  if (!reading || reading.at === null) return same("No data yet", reading?.error ?? "");
  const since = age(d, reading.at);
  return same(`No answer for ${since}`, reading.error ?? `Values from ${since} ago`);
}

export const alone = ({ refused }: { refused: boolean }) =>
  refused ? "This device is not allowed" : "No connection to the VPS";

export function headline(d: Dashboard): string {
  if (d.offline) return alone(d);
  const count = waiting(d).length;
  if (count) return `${some(count, "item")} ${count === 1 ? "needs" : "need"} attention`;
  const lost = silences(d);
  if (lost.length) return `No answer from ${listed(lost.map(({ name }) => name))}`;
  return seen(d).length ? "Nothing new" : "All good";
}

/** The light on a roof, and the dot on a page of the navigation. */
export function flagOf(d: Dashboard, page: PageName): Flag | null {
  const [first] = waiting(d, page);
  if (first) return TONE[first.level];
  return silences(d).some((lost) => lost.page === page) ? "old" : null;
}

function floors<Item>(items: Item[], count: number, floor: (item: Item) => Floor): Floor[] {
  const lit = items.slice(0, count).map(floor);
  return [...lit, ...Array<Floor>(count - lit.length).fill("off")];
}

/** Every light repeats a row of the page. */
export function cityData(d: Dashboard): CityData {
  const cluster = d.cluster.data;
  const none = { used: 0, reserved: 0, budget: 0 };
  const { used, reserved, budget } = cluster ? totals(cluster, d.now) : none;
  const flags: CityData["flags"] = {};
  for (const building of BUILDINGS) {
    const flag = flagOf(d, building);
    if (flag) flags[building] = flag;
  }
  const tasks = taskViews(d.mistral.data?.tasks ?? [], d.alerts);
  return {
    used: Math.round(percent(used, budget)),
    reserved: Math.round(percent(reserved, budget)),
    running: cluster?.running ?? 0,
    mistral: floors(tasks, 3, ({ step }) => (step === "you" || step === "work" ? step : "off")),
    agents: floors(sessions(d), 4, ({ state }) => {
      const { swatch } = look(state);
      return swatch === "idle" ? "off" : (swatch as Floor);
    }),
    spent: price(d.mistral.data ? spentThisMonth(d.mistral.data) : 0),
    storage: Math.round((d.server.data?.storage ?? 0) / 2),
    memory: Math.round((d.server.data?.memory ?? 0) / 2),
    flags,
    silent: BUILDINGS.filter((building) => isDark(d, building)),
  };
}

export const documentTitle = (d: Dashboard) => {
  const count = d.offline ? 0 : waiting(d).length;
  return count ? `(${count}) VPS` : "VPS";
};

