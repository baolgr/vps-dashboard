/** What the pages say when something is missing, old or over: never that all is well. */

import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it } from "vitest";
import { merge } from "./api/dashboard";
import { store } from "./api/store";
import type { Campaign, ClusterData, Past, ServerData } from "./api/types";
import { alert, job, NOW, silent, state } from "./test/state";
import { Agents } from "./pages/Agents";
import { Cluster } from "./pages/Cluster";
import { History } from "./pages/History";
import { Home } from "./pages/Home";
import { Server } from "./pages/Server";

const DAY = 24 * 3600;
let root: HTMLElement;
const draw = (page: ComponentChildren) => {
  void act(() => {
    render(page, root);
  });
  return root.textContent;
};

beforeEach(() => {
  root = document.body.appendChild(document.createElement("main"));
});
afterEach(() => {
  draw(null);
  root.remove();
  Object.assign(store, { history: null, jobs: null });
  store.lost.history = false;
});

/** The made-up state, where one source says something else. */
function where(changes: { cluster?: Partial<ClusterData>; server?: Partial<ServerData> }, alerts = [alert()]) {
  const all = state({ alerts });
  for (const [name, change] of Object.entries(changes)) Object.assign(all.sources[name]?.data as object, change);
  return merge(all, null);
}
const budget = (changes: Partial<Campaign> = {}): Campaign => ({
  name: "scaling",
  host: "trillium",
  budget: 100,
  used: 50,
  reserved: 12,
  expires_at: NOW + 20 * DAY,
  ...changes,
});
const past = (id: number, changes: Partial<Past> = {}): Past => ({
  id: `server:unit:${id}`,
  domain: "server",
  level: "problem",
  title: `Service ${id} was down`,
  link: "server",
  group: "",
  started: NOW - id * 3600,
  ended: NOW - id * 3600 + 60,
  done: "solved",
  ...changes,
});

it("warns about a budget when the server does, which knows the limit of the user", () => {
  const isFull = alert({ id: "cluster:budget:scaling", level: "action" });
  const page = (used: number, alerts = [isFull]) =>
    draw(<Cluster d={where({ cluster: { campaigns: [budget({ used })] } }, alerts)} item={null} />);
  expect(page(50)).toContain("62 % committed");
  expect(page(85, [])).not.toContain("committed");
});

it.each([
  ["cannot be read", { campaigns: [], unread: [{ name: "scaling", since: NOW - 60 }] }, "The budget cannot be read"],
  ["has ended", { campaigns: [budget({ expires_at: NOW - DAY })] }, "Every budget has ended"],
  ["was never made", { campaigns: [] }, "No budget yet"],
])("does not mistake a budget that %s for another", (_, cluster, words) => {
  const page = draw(<Cluster d={where({ cluster })} item={null} />);
  expect(page).toContain(words);
  expect(page.includes("No budget yet")).toBe(words === "No budget yet");
});

it("counts well what is not listed", () => {
  const page = (running: number) => {
    const jobs = [job({ state: "running" })];
    return draw(<Cluster d={where({ cluster: { jobs, running } })} item={null} />);
  };
  expect(page(2)).toContain("1 more is not listed here.");
  expect(page(3)).toContain("2 more are not listed here.");
});

it("goes to a failed job that was put away, and offers to run it again", () => {
  const d = where({ cluster: { jobs: [job()] } }, [alert({ seen: true })]);
  draw(<Cluster d={d} item="4812" />);
  expect(root.querySelector("[data-id='4812'].on")?.textContent).toContain("Run it again");
  expect(root.textContent).toContain("Nothing runs and nothing waits.");
  draw(null);
  expect(draw(<Home d={d} />)).toContain("Budgets"); // no job to look at
});

it("does not say that a job was seen when nothing is known of its alert", () => {
  const page = draw(<Cluster d={where({ cluster: { jobs: [job()] } }, [])} item={null} />);
  expect(page).toContain("1 job failed");
  expect(page).not.toContain("seen");
});

it("does not offer to mark all when there is only one", () => {
  const page = draw(<Cluster d={where({ cluster: { jobs: [job()] } })} item={null} />);
  expect(page).toContain("1 job failed");
  expect(page).not.toContain("Mark all as seen");
  expect(root.querySelectorAll(".tick")).toHaveLength(1);
});

it("says what is not there any more by its name", () => {
  expect(draw(<Cluster d={where({})} item="77" />)).toContain("Job 77 is not listed any more. Look in History");
  const page = draw(<Cluster d={where({})} item="old-runs" />);
  expect(page).toContain("old-runs is not listed any more.");
  expect(page).not.toContain("Job old-runs");
});

it("shows the past errors of the month to who comes from one of them", () => {
  store.history = { past: [past(20 * 24)], actions: [] };
  expect(draw(<Server d={where({})} item={null} />)).toContain("No errors in this period.");
  draw(null);
  expect(draw(<Server d={where({})} item="errors" />)).toContain("Service 480 was down");
});

it("gives a colour to the updates only once they have their alert", () => {
  const updates = {
    packages: [{ name: "openssl", old: "1", new: "2", security: true }],
    read_at: NOW,
    security_since: NOW - 5 * 3600,
    last_run: NOW,
  };
  const colours = (...ids: string[]) => {
    const alerts = ids.map((id) => alert({ id, domain: "server", level: "action", seen: true }));
    draw(<Server d={where({ server: { updates } }, alerts)} item={null} />);
    return root.querySelectorAll("[data-id=updates] .tw").length;
  };
  expect(colours()).toBe(0);
  expect(colours("server:security")).toBe(1);
});

it("says that the updates have stopped, not that all is up to date", () => {
  const stopped = alert({ id: "server:automatic", domain: "server", level: "action" });
  expect(draw(<Home d={where({}, [stopped])} />)).toContain("UpdatesStopped");
  expect(draw(<Home d={where({}, [])} />)).toContain("UpdatesUp to date");
});

it("does not say that no session is open when nobody knows", () => {
  const d = merge(state({ sources: { claude: silent(300) } }), null);
  const page = draw(<Agents d={d} />);
  expect(page).toContain("What is open is not known.");
  expect(page).not.toContain("No session");
  expect(draw(<Home d={d} />)).toContain("SessionsUnknown");
  expect(draw(<Agents d={where({})} />)).toContain("No session is open");
});

it("does not count the commands that it could not read", () => {
  const page = () => draw(<History d={where({})} item="actions" />);
  expect(page()).not.toMatch(/0 commands|No command/);
  store.lost.history = true;
  expect(page()).toContain("They cannot be read for now.");
  store.history = { past: [], actions: [] };
  expect(page()).toContain("0 commands sent in 30 days");
});

it.each([
  [
    "",
    "alerts",
    () => {
      const last = store.history?.past ?? [];
      store.history = { past: [past(9 - last.length), ...last], actions: [] };
    },
  ],
  [
    "jobs",
    "jobs",
    () => {
      const sent = { host: "trillium", campaign: "scaling", limit: 60, gpus: 1, attempt: 1, exit_code: "0" };
      const last = store.jobs ?? [];
      const name = `job_${last.length}`;
      const next = { ...sent, id: name, name, note: null, sent: NOW - 60, ended: NOW, ran: 60 };
      store.jobs = [{ ...next, state: "completed" }, ...last];
    },
  ],
  [
    "actions",
    "commands",
    () => {
      const last = store.history?.actions ?? [];
      const next = { at: NOW - 100 + last.length, domain: "server", title: `Backup ${last.length}` };
      store.history = { past: [], actions: [{ ...next, link: "server", error: null }, ...last] };
    },
  ],
])("keeps the rows of History when a new one comes (%s: %s)", (item, _, add) => {
  const rows = () => [...root.querySelectorAll(".als > li:not(.day), .it")];
  const page = () => draw(<History d={where({}, [])} item={item} />);
  add();
  add();
  page();
  const before = rows();
  const texts = before.map(({ textContent }) => textContent);
  expect(before).toHaveLength(2);
  add();
  page();
  expect(rows().slice(1)).toEqual(before);
  expect(before.map(({ textContent }) => textContent)).toEqual(texts);
});
