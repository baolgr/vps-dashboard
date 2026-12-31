import { expect, it } from "vitest";
import { merge } from "../api/dashboard";
import type { AgentData, AlertView, ClusterData } from "../api/types";
import { alert, job, NOW, silent, state, task } from "../test/state";
import { agentsTitle, sessions } from "./agents";
import { isLost, lastNews, totals } from "./cluster";
import {
  cityData,
  darkTitle,
  documentTitle,
  flagOf,
  headline,
  isDark,
  pastPlaceOf,
  placeOf,
  seen,
  waiting,
} from "./status";

const quiet = merge(state(), null);

it("says that all is good", () => {
  expect(headline(quiet)).toBe("All good");
  expect(documentTitle(quiet)).toBe("VPS");
  expect(cityData(quiet).flags).toEqual({});
});

it("shows the problems first, then the newest", () => {
  const alerts = [
    alert({ id: "a", level: "action", started: NOW - 1, group: "" }),
    alert({ id: "b", started: NOW - 900 }),
    alert({ id: "c", started: NOW - 60 }),
    alert({ id: "d", seen: true }),
  ];
  const d = merge(state({ alerts }), null);
  expect(waiting(d).map(({ id }) => id)).toEqual(["c", "b", "a"]);
  expect(headline(d)).toBe("3 items need attention");
  expect(documentTitle(d)).toBe("(3) VPS");
  expect(flagOf(d, "cluster")).toBe("bad");
});

it("tells what was seen, without counting it", () => {
  const d = merge(state({ alerts: [alert({ seen: true })] }), null);
  expect(headline(d)).toBe("Nothing new");
  expect(flagOf(d, "cluster")).toBeNull();
});

it("tells a source that does not answer, without counting it", () => {
  const last = state().sources["mistral"]?.data;
  const d = merge(state({ sources: { mistral: silent(840, last) } }), null);
  expect(headline(d)).toBe("No answer from Mistral");
  expect(waiting(d)).toEqual([]);
  expect(flagOf(d, "mistral")).toBe("old");
  expect([isDark(d, "mistral"), isDark(d, "cluster")]).toEqual([true, false]);
  expect(darkTitle(d, "mistral").long).toBe("No answer for 14 min");
});

it("tells an expired session from a server that does not answer", () => {
  const cluster = (host: Partial<ClusterData["hosts"][number]>, alerts: AlertView[] = []) => {
    const next = state({ alerts });
    const source = next.sources["cluster"];
    const data = source?.data as ClusterData;
    const away = { since: NOW - 1320, lost_at: NOW - 1320 };
    data.hosts = data.hosts.map((known) => ({ ...known, ...away, ...host }));
    return merge(next, null);
  };
  const asks = alert({ id: "cluster:trillium", level: "action", group: "" });
  const expired = cluster({ state: "expired" }, [asks]);
  expect(darkTitle(expired, "cluster")).toMatchObject({ long: "Session expired", flag: "wait" });
  expect(headline(expired)).toBe("1 item needs attention");
  const known = cluster({ state: "expired" }, [{ ...asks, seen: true }]);
  expect(darkTitle(known, "cluster")).toMatchObject({ long: "Session expired", flag: "old" });
  const lost = cluster({ state: "silent" });
  expect(darkTitle(lost, "cluster")).toMatchObject({ long: "No answer for 22 min", flag: "old" });
  expect(headline(lost)).toBe("No answer from Trillium");
  // The reason has changed since: the values are older than it.
  const later = cluster({ state: "expired", since: NOW - 60 });
  expect(darkTitle(later, "cluster").lead).toBe("Trillium, values from 22 min ago");
});

it("lights the city with the figures of the page", () => {
  const jobs = [job({ state: "running" }), job({ id: "2", state: "running" })];
  const tasks = [task(), task({ id: "c0056", state: "running", outcome: null, result: null })];
  const review = { id: "mistral:task:c0055", link: "mistral/c0055", domain: "mistral" };
  const alerts = [alert({ ...review, level: "action" })];
  const city = cityData(merge(state({ jobs, tasks, alerts }), null));
  expect(city).toMatchObject({ used: 47, reserved: 13, running: 2, storage: 34, memory: 17 });
  expect(city.mistral).toEqual(["you", "work", "off"]);
  expect(city.flags).toEqual({ mistral: "wait" });
});

it("tells many alerts of the same kind in one line, and hides them together", () => {
  const failed = (n: number, isSeen = false) =>
    alert({ id: `f${n}`, link: `cluster/${n}`, started: NOW - 100 + n, seen: isSeen });
  const five = merge(state({ alerts: [1, 2, 3, 4, 5].map((n) => failed(n)) }), null);
  expect(headline(five)).toBe("5 items need attention");

  const other = alert({ id: "x", group: "", started: NOW - 200 });
  const many = [1, 2, 3, 4, 5, 6].map((n) => failed(n));
  const d = merge(state({ alerts: [other, ...many, failed(7, true)] }), null);
  expect(waiting(d).map(({ title, link }) => [title, link])).toEqual([
    ["6 jobs of scaling failed", "cluster"],
    ["eval_s3 failed", "cluster/4812"],
  ]);
  expect(waiting(d)[0]?.ids).toHaveLength(6);
  expect(seen(d)[0]?.ids).toEqual(["f7"]);
});

it("does not say that an agent works when nobody knows", () => {
  const session = (id: string, more: object = {}) => ({ id, name: id, state: "working", since: NOW - 60, ...more });
  const agent = (type: string, ...list: object[]): AgentData =>
    ({ type, sessions: list }) as AgentData;
  const claude = silent(10800, agent("Claude", session("a"), session("b", { state: "closed" })));
  const codex = { ...silent(5, agent("Codex", session("c"))), state: "fresh" as const };
  const some = merge(state({ sources: { claude, codex } }), null);
  expect(sessions(some).map(({ id, state }) => [id, state])).toEqual([
    ["c", "working"],
    ["a", "lost"],
    ["b", "closed"],
  ]);
  expect(agentsTitle(some).long).toBe("No answer from Claude");
  expect([isDark(some, "agents"), flagOf(some, "agents")]).toEqual([false, "old"]);
  expect(cityData(some).agents).toEqual(["work", "off", "off", "off"]);

  const none = merge(state({ sources: { claude, codex: silent(10800, codex.data) } }), null);
  expect(isDark(none, "agents")).toBe(true);
  expect(darkTitle(none, "agents").long).toBe("No answer for 3 h");
  expect(merge(state({ sources: { claude: silent(0) } }), null).agents["claude"]?.data).toBeNull();
});

it("does not count what has ended, nor the time without news", () => {
  const data = state().sources["cluster"]?.data as ClusterData;
  const [campaign] = data.campaigns;
  if (!campaign) throw new Error("no campaign");
  data.campaigns.push({ ...campaign, name: "old", budget: 500, expires_at: NOW - 1 });
  expect(totals(data, NOW).budget).toBe(70);
  const running = job({ state: "running" });
  expect([lastNews(data, running, NOW), isLost(data, running)]).toEqual([NOW, false]);
  data.unread = [{ name: "scaling", since: NOW - 3600 }];
  expect([lastNews(data, running, NOW), isLost(data, running)]).toEqual([NOW - 3600, true]);
  data.hosts = data.hosts.map((host) => ({ ...host, state: "silent", lost_at: NOW - 7200 }));
  expect(lastNews(data, running, NOW)).toBe(NOW - 7200);
  expect(isLost(data, job())).toBe(false); // it has failed, whatever happens to its server
});

it.each([
  ["cluster:failed:4812", "cluster/4812", "cluster/4812"],
  ["cluster:failed:f1", "cluster", "cluster/failed"], // eight of them in one line
  ["cluster:budget:long context", "cluster", "cluster/long%20context"],
  ["cluster:trillium", "cluster", "cluster"],
  ["mistral:freeze", "mistral", "mistral/pause"],
  ["mistral:service", "mistral", "mistral"],
  ["server:storage", "server", "server/usage"],
  ["server:backup:late", "server", "server/backup"],
  ["server:restart", "server", "server/updates"],
])("leads from %s to the part of the page about it", (id, link, place) => {
  expect(placeOf({ id, link })).toBe(place);
});

it("leads from a past problem of the server to the list of its errors", () => {
  const past = { id: "server:unit:x", domain: "server", level: "problem", link: "server/x" };
  expect(pastPlaceOf(past as Parameters<typeof pastPlaceOf>[0])).toBe("server/errors");
  const other = { ...past, id: "cluster:failed:4812", domain: "cluster", link: "cluster/4812" };
  expect(pastPlaceOf(other as Parameters<typeof pastPlaceOf>[0])).toBe("cluster/4812");
});
