/** What the page shows, kept outside the components: a change draws the whole page at once. */

import { ask, merge, read, readings, tags, type Dashboard } from "./dashboard";
import type { History, PastJob, State, Task, Usage } from "./types";

/** Seconds between two readings while the page is visible. */
const PERIOD = 10;
/** After an opening, the collectors have just been woken up: look again soon. */
const SOON = [2, 4];

/** Older than this without an answer: the page says that it is alone. */
const ALONE_AFTER = 25;
/** An answer usually takes a tenth of a second. After this one, do not wait for it to say so. */
const PATIENCE = 2;
const TIMEOUT = 8;

let dashboard: Dashboard | null = null;
let received = 0;
let failed = false;
/** When the question that waits for an answer was asked. */
let asked = Infinity;
let turn = 0;
/** Changes on their way: what the server says before they are saved would undo them on the page. */
let saving = 0;
let timer = 0;
let late = 0;
let soon: number[] = [];
let changed: () => void = () => undefined;

const seconds = () => Date.now() / 1000;

/** What only some pages need. `null`: not read yet. */
export const store = {
  history: null as History | null,
  usage: null as Usage | null,
  /** Every task: the state only has the last ones. */
  tasks: null as Task[] | null,
  /** Every job ever sent. */
  jobs: null as PastJob[] | null,
  /** The last reading failed. */
  lost: { history: false, usage: false, tasks: false, jobs: false },
  refused: false,
  /** Another version of the site is installed. */
  isOutdated: false,
};

/** Its name changes with each version. */
const script = document.querySelector("script[src^='/assets/']")?.getAttribute("src");

/** The data at this instant, on the clock of the server. */
export function current(): Dashboard | null {
  if (!dashboard) return null;
  const since = Math.max(0, seconds() - received);
  const isSilent = failed || seconds() - asked >= PATIENCE;
  return {
    ...dashboard,
    now: Math.floor(dashboard.now + since),
    offline: store.refused || (isSilent && since > ALONE_AFTER),
    refused: store.refused,
  };
}

function accept(state: State) {
  dashboard = merge(state, dashboard);
  received = seconds();
  failed = false;
}

export function start(first: State | null, onChange: () => void) {
  changed = onChange;
  if (first) accept(first);
  // A browser can open its own old copy of the page: its data must not look new.
  const isCopy = first !== null && received - first.now > 60;
  if (isCopy) received = first.now;
  soon = [...SOON];
  plan(first && !isCopy ? soon.shift() : 0);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clearTimeout(timer);
      return;
    }
    soon = [...SOON];
    asked = Infinity; // what was lost before the sleep says nothing about now
    failed = false;
    void refresh();
    changed(); // the ages first: the device may have slept for hours
  });
  addEventListener("online", () => void refresh());
}

function plan(delay = PERIOD) {
  clearTimeout(timer);
  if (!document.hidden) timer = window.setTimeout(() => void refresh(), delay * 1000);
}

export async function refresh(): Promise<void> {
  if (saving) return; // it starts again just after
  const mine = ++turn;
  clearTimeout(timer);
  clearTimeout(late);
  asked = Math.min(asked, seconds());
  late = window.setTimeout(changed, PATIENCE * 1000);
  try {
    const response = await ask(`/api/state?${tags(dashboard).join(",")}`, TIMEOUT);
    if (mine !== turn) return; // a more recent request is on its way
    store.refused = response.status === 403;
    if (!response.ok) throw new Error(`state: ${response.status}`);
    const latest = response.headers.get("Site-Script");
    store.isOutdated = !!script && !!latest && latest !== script;
    const state = (await response.json()) as State;
    if (mine !== turn) return;
    accept(state);
  } catch {
    if (mine !== turn) return;
    failed = true;
  }
  asked = Infinity;
  clearTimeout(late);
  changed();
  plan(isOld() ? soon.shift() : PERIOD);
}

/** The data come from before the page was opened. */
const isOld = () =>
  dashboard !== null && readings(dashboard).some(({ at }) => at && dashboard && dashboard.now - at > 20);

/** Hides alerts on every device, or shows them again. The page does not wait for the answer, which
 * is the reason why it was not saved, or nothing. */
export async function mark(ids: string[], seen: boolean): Promise<string> {
  const show = (value: boolean) => {
    if (!dashboard) return;
    const alerts = dashboard.alerts.map((a) => (ids.includes(a.id) ? { ...a, seen: value } : a));
    dashboard = { ...dashboard, alerts };
  };
  turn++; // an answer already on its way would undo it
  asked = Infinity;
  saving++;
  show(seen);
  const save = async (id: string) => {
    const path = `/api/seen/${encodeURIComponent(id)}`;
    const { ok, status } = await ask(path, TIMEOUT, seen ? "PUT" : "DELETE");
    if (ok || status === 404) return ""; // 404: the alert is over, nothing to hide
    return status === 403 ? "this device is not allowed" : "the VPS had a problem";
  };
  const problems = await Promise.all(
    ids.map((id) => save(id).catch(() => "the VPS does not answer")),
  );
  const problem = problems.find(Boolean) ?? "";
  if (problem) show(!seen);
  saving--;
  void refresh();
  return problem;
}

async function readInto(name: keyof typeof store.lost, path: string) {
  try {
    Object.assign(store, { [name]: await read(path) });
    store.lost[name] = false;
  } catch {
    store.lost[name] = true;
  }
}

/** The past and the curves: read before they are needed, then each time their page opens. */
export async function readMore(): Promise<void> {
  await Promise.all([
    readInto("history", "/api/history"),
    readInto("usage", "/api/server/usage"),
  ]);
  changed();
}

const onTheirWay = new Map<string, Promise<void>>();

/** A long list, only read when a page needs it. */
function readList(name: "tasks" | "jobs", path: string): Promise<void> {
  const known = onTheirWay.get(name);
  if (known) return known;
  const reading = readInto(name, path).then(() => {
    onTheirWay.delete(name);
    changed();
  });
  onTheirWay.set(name, reading);
  return reading;
}

export const readTasks = () => readList("tasks", "/api/documents/mistral/tasks");
export const readJobs = () => readList("jobs", "/api/documents/cluster/jobs");
