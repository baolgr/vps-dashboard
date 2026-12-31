import { fireEvent, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ClusterData, PastJob, State } from "./api/types";
import { watchReload } from "./test/reload";
import { alert, job, NOW, silent, state, task } from "./test/state";

/** `null`: the question stays without an answer, as when a connection is lost in silence. */
type Answer = Response | Error | null;
let answers: Record<string, () => Answer>;
const asked = vi.fn<(method: string, path: string) => void>();
let site: AbortController;

beforeEach(() => {
  answers = {};
  asked.mockClear();
  vi.setSystemTime(NOW * 1000);
  vi.stubGlobal("fetch", (path: string, { method = "GET" } = {}) => {
    asked(method, path);
    const [, make = () => new Response("", { status: 404 })] =
      Object.entries(answers).find(([start]) => path.startsWith(start)) ?? [];
    const answer = make();
    if (!answer) return new Promise(() => undefined);
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  // The site listens and reads for ever: each test ends with its own.
  site = new AbortController();
  const later = globalThis.setTimeout;
  vi.stubGlobal("setTimeout", (action: () => void, delay?: number) => {
    const { signal } = site;
    return later(() => {
      if (!signal.aborted) action();
    }, delay);
  });
  for (const target of [document, window] as EventTarget[]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation((type, listener) => {
      add(type, listener, { signal: site.signal });
    });
  }
});

afterEach(() => {
  vi.useRealTimers();
  site.abort();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const json = (value: unknown) => () => new Response(JSON.stringify(value));

/** The whole site, as the server sends it. `place`: what the browser has kept of the page. */
async function open(first: State | null, hash = "", place: object | null = null) {
  history.replaceState(place, "", hash || "#home");
  document.body.innerHTML = `<div id="app"></div><script id="state" type="application/json"></script>`;
  const block = document.getElementById("state");
  if (block && first) block.textContent = JSON.stringify(first);
  if (first) answers["/api/state"] ??= json(first);
  vi.resetModules();
  await import("./main");
}

const title = () => document.querySelector("h1")?.textContent;
const button = (words: string) => {
  const found = [...document.querySelectorAll("button")].find(({ textContent }) => textContent === words);
  if (!found) throw new Error(`No button "${words}"`);
  return found;
};

it("shows everything at once, without asking anything", async () => {
  await open(state({ jobs: [job()], alerts: [alert()] }));
  expect(title()).toBe("1 item needs attention");
  expect(document.title).toBe("(1) VPS");
  for (const words of ["33 of 70 GPU-h", "$1.87", "67 %", "9 h ago"]) {
    expect(document.body.textContent).toContain(words);
  }
  expect(asked).not.toHaveBeenCalled();
});

it("waits for its style, without which it can measure nothing", async () => {
  const style = document.head.appendChild(document.createElement("link"));
  Object.assign(style, { rel: "stylesheet", href: "/style.css" });
  await open(state());
  expect(document.getElementById("app")?.innerHTML).toBe("");
  style.dispatchEvent(new Event("load"));
  expect(title()).toBe("All good");
  style.remove();
});

it("hides an alert before the server answers, and can undo it", async () => {
  await open(state({ alerts: [alert()] }));
  let isSeen = false;
  answers["/api/seen/"] = () => new Response(null, { status: 204 });
  answers["/api/state"] = () => json(state({ alerts: [alert({ seen: isSeen })] }))();
  isSeen = true;
  fireEvent.click(button("Seen"));
  expect(title()).toBe("Nothing new");
  expect(asked).toHaveBeenCalledWith("PUT", "/api/seen/cluster%3Afailed%3A4812");
  isSeen = false;
  fireEvent.click(button("Undo"));
  expect(title()).toBe("1 item needs attention");
  expect(asked).toHaveBeenCalledWith("DELETE", "/api/seen/cluster%3Afailed%3A4812");
});

it("puts the failed jobs away one by one, then all at once, and can bring them back", async () => {
  const ids = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
  const jobs = ids.map((id) => job({ id, name: `eval_${id}` }));
  const alerts = ids.map((id) =>
    alert({ id: `cluster:failed:${id}`, title: `eval_${id} failed`, link: `cluster/${id}` }),
  );
  const saved = new Set<string>();
  answers["/api/seen/"] = () => new Response(null, { status: 204 });
  answers["/api/state"] = () =>
    json(state({ jobs, alerts: alerts.map((a) => ({ ...a, seen: saved.has(a.id) })) }))();
  await open(state({ jobs, alerts }), "#cluster");
  const groups = () => [...document.querySelectorAll(".gh h2")].map(({ textContent }) => textContent.trim());
  expect(title()).toBe("10 jobs failed");
  expect(groups()).toContain("Failed 10");
  expect(document.body.textContent).not.toContain("Needs attention"); // the group says it

  saved.add("cluster:failed:2");
  fireEvent.click(document.querySelector("[data-id='2'] .tick") ?? document);
  expect(title()).toBe("9 jobs failed");
  expect(groups()).toEqual(expect.arrayContaining(["Failed 9", "Failed, seen 1"]));
  expect(document.querySelector("[data-id='2']")).toBeNull(); // put away, and the row did not open
  expect(document.querySelector("details.on")).toBeNull();

  asked.mockClear();
  alerts.forEach(({ id }) => saved.add(id));
  fireEvent.click(button("Mark all as seen"));
  expect(asked.mock.calls.filter(([method]) => method === "PUT")).toHaveLength(9); // two were not on the screen
  expect(title()).toBe("No jobs");
  expect(groups()).toContain("Failed, seen 10");
  expect(document.body.textContent).toContain("9 marked as seen");
  fireEvent.click(button("Show"));
  expect(document.querySelectorAll("[data-id='failed'] details")).toHaveLength(10);
  expect(document.querySelector(".tick")).toBeNull();

  alerts.forEach(({ id }) => id !== "cluster:failed:2" && saved.delete(id));
  fireEvent.click(button("Undo"));
  expect(title()).toBe("9 jobs failed");
});

it("shows the alert again when it could not be saved", async () => {
  await open(state({ alerts: [alert()] }));
  answers["/api/seen/"] = () => new Error("offline");
  fireEvent.click(button("Seen"));
  await waitFor(() => {
    expect(title()).toBe("1 item needs attention");
  });
  expect(document.body.textContent).toContain("Not saved: the VPS does not answer");
  answers["/api/seen/"] = () => new Response("", { status: 403 });
  fireEvent.click(button("Seen"));
  await waitFor(() => {
    expect(document.body.textContent).toContain("Not saved: this device is not allowed");
  });
});

it("does not read the page again while an alert leaves, and shows it again without the network", async () => {
  await open(state({ alerts: [alert()] }));
  answers["/api/seen/"] = () => null;
  asked.mockClear();
  fireEvent.click(button("Seen"));
  fireEvent(window, new Event("online"));
  expect(asked.mock.calls.map(([method]) => method)).toEqual(["PUT"]);
  expect(title()).toBe("Nothing new");

  answers["/api/seen/"] = answers["/api/state"] = () => new Error("offline");
  fireEvent.click(button("Undo"));
  await waitFor(() => {
    expect(document.body.textContent).toContain("Not saved");
  });
  expect(title()).toBe("Nothing new"); // as before the press
});

it("does not hide two alerts with a double click", async () => {
  await open(state({ alerts: [alert(), alert({ id: "x", title: "x is down" })] }));
  answers["/api/seen/"] = () => null;
  fireEvent.click(button("Seen"), { detail: 1 });
  fireEvent.click(button("Seen"), { detail: 2 });
  expect(title()).toBe("1 item needs attention");
});

it("hides many alerts of the same kind at once", async () => {
  const alerts = Array.from({ length: 8 }, (_, n) => alert({ id: `f${n}` }));
  await open(state({ alerts }));
  answers["/api/seen/"] = () => null;
  expect(title()).toBe("1 item needs attention");
  expect(document.querySelector(".als")?.textContent).toContain("8 jobs of scaling failed");
  fireEvent.click(button("Seen"));
  expect(title()).toBe("Nothing new");
  expect(asked.mock.calls.filter(([method]) => method === "PUT")).toHaveLength(8);
  fireEvent.click(document.querySelector("nav a[href='#history']") ?? document);
  expect(document.querySelector(".lead")?.textContent).toBe("1 active");
  expect(document.querySelector("aside")?.textContent).toContain("Cluster1");
});

/** The device sleeps, then the page is looked at again. */
function sleep(hours: number) {
  vi.useFakeTimers({ now: Date.now(), toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(Date.now() + hours * 3600_000);
  document.dispatchEvent(new Event("visibilitychange"));
}

it("does not show old values as new when nobody answers after a sleep", async () => {
  await open(state());
  expect(title()).toBe("All good");
  answers["/api/state"] = () => null;
  sleep(8);
  expect(document.querySelector(".fresh")?.textContent).toBe("Updated 8 h ago");
  await vi.advanceTimersByTimeAsync(2100);
  expect(title()).toBe("No connection to the VPS");

  location.hash = "#history";
  dispatchEvent(new PopStateEvent("popstate"));
  expect(document.querySelector(".lead")?.textContent).toContain("No connection to the VPS");
});

it("does not say that the connection is lost when the answer comes", async () => {
  await open(state());
  answers["/api/state"] = json(state());
  sleep(8);
  await vi.advanceTimersByTimeAsync(2100);
  expect(title()).toBe("All good");
  expect(document.querySelector(".fresh")?.textContent).toBe("Updated just now");
});

it("gives up a question that stays without an answer", async () => {
  const signals: unknown[] = [];
  await open(state());
  vi.stubGlobal("fetch", (_: string, { signal }: RequestInit = {}) => {
    signals.push(signal);
    return Promise.reject(new Error("offline"));
  });
  document.dispatchEvent(new Event("visibilitychange"));
  expect(signals).toHaveLength(1);
  expect(signals[0]).toBeInstanceOf(AbortSignal);
});

const stayThere = () => Promise.resolve();
function writeSomewhere() {
  document.body.append(document.createElement("textarea"));
  document.querySelector<HTMLElement>("body > textarea")?.focus();
  return stayThere();
}

/** On the page of the settings, then away from it. */
async function changeSettings() {
  location.hash = "#settings";
  const add = () => document.querySelector("[aria-label='New command']");
  await waitFor(() => {
    expect(add()).toBeTruthy();
  });
  fireEvent.click(add() ?? document);
  location.hash = "#home";
  await waitFor(() => {
    expect(title()).toBe("All good");
  });
}

it.each([
  ["the page that was left", "#home", 1, stayThere],
  ["a text that is open", "#cluster/4812/read", 0, stayThere],
  ["a terminal", "#terminal", 0, stayThere],
  ["a field that is used", "#home", 0, writeSomewhere],
  ["settings that are not saved", "#home", 0, changeSettings],
])("takes the new version of the site when the user comes back to %s", async (_, hash, times, act) => {
  const script = document.head.appendChild(document.createElement("script"));
  script.setAttribute("src", "/assets/index-old.js");
  const reload = watchReload();
  answers["/api/state"] = () =>
    new Response(JSON.stringify(state()), { headers: { "Site-Script": "/assets/index-new.js" } });
  await open(state({ jobs: [job()] }), hash);
  await act();
  fireEvent(window, new Event("online"));
  await waitFor(() => {
    expect(asked).toHaveBeenCalledWith("GET", expect.stringContaining("/api/state"));
  });
  await new Promise((resolve) => setTimeout(resolve, 250));
  expect(reload).not.toHaveBeenCalled(); // somebody looks at it
  sleep(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(reload).toHaveBeenCalledTimes(times);
  script.remove();
});

it("finds the page as it was when the browser loads it again", async () => {
  await open(state({ jobs: [job()] }), "#cluster");
  fireEvent.click(document.querySelector("[data-id='4812'] summary") ?? document);
  Object.assign(window, { scrollY: 240 });
  Object.defineProperty(document, "hidden", { value: true, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
  Reflect.deleteProperty(document, "hidden");
  const goTo = vi.fn();
  Object.assign(window, { scrollY: 0, scrollTo: goTo });
  await open(state({ jobs: [job()] }), "#cluster", history.state as object);
  expect(document.querySelector<HTMLDetailsElement>("[data-id='4812']")?.open).toBe(true);
  expect(goTo).toHaveBeenLastCalledWith(0, 240);
  // It was too short to go there: again with what comes, but never against the user.
  const more = async () => {
    goTo.mockClear();
    fireEvent(window, new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    return goTo.mock.calls;
  };
  expect(await more()).toEqual([[0, 240]]);
  fireEvent(window, new Event("wheel"));
  expect(await more()).toEqual([]);
});

it("finds the task that was being written when the browser loads the page again", async () => {
  answers["/api/control"] = () => null;
  const field = () => document.querySelector<HTMLTextAreaElement>(".win textarea");
  const write = async () => {
    await open(state(), "#mistral");
    fireEvent.click(button("New task"));
    await waitFor(() => {
      expect(field()).toBeTruthy();
    });
  };
  await write();
  fireEvent.input(field() ?? document, { target: { value: "Prove the bound" } });
  await write();
  expect(field()?.value).toBe("Prove the bound");
  fireEvent.input(field() ?? document, { target: { value: " " } });
  await write();
  expect(field()?.value).toBe("");
});

it("opens the row of an alert, and its log from the address", async () => {
  answers["/api/documents/cluster/4812"] = () => new Response("step 1\nKilled");
  await open(state({ jobs: [job()] }), "#cluster/4812/read");
  await waitFor(() => {
    expect(document.querySelector("dialog[open] pre .e")?.textContent).toBe("Killed");
  });
  expect(document.querySelector<HTMLDetailsElement>("[data-id='4812']")?.open).toBe(true);
  fireEvent.click(button("Close"));
  expect(document.querySelector("dialog[open]")).toBeNull();
  expect(location.hash).toBe("#cluster/4812");
});

it("keeps the line that is read while a log grows, and else its end", async () => {
  // A line is 20 points high, under what is scrolled.
  const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const at = this.parentElement?.matches(".sb pre") ? [...(this.parentElement.children)].indexOf(this) : -1;
    const top = at < 0 ? 0 : at * 20 - (sheet()?.scrollTop ?? 0);
    return { top, bottom: top + 20, left: 0, right: 0, width: 0, height: 20 } as DOMRect;
  });
  const sheet = () => document.querySelector(".sb");
  const lines = () => [...document.querySelectorAll(".sb pre span")];
  const first = state({ jobs: [job({ state: "running", at: NOW - 600 })] });
  let [from, turn] = [0, 0];
  answers["/api/documents/cluster/4812"] = () =>
    new Response([...Array.from({ length: 9 }, (_, i) => `step ${from + i}`), `${turn} %`].join("\n"));
  await open(first, "#cluster/4812/read");
  await waitFor(() => {
    expect(lines()).toHaveLength(10);
  });
  const usual = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTo") ?? {};
  const scrolls = (toY: (y: number, from: number) => number) =>
    function (this: Element, _x: number, y: number) {
      this.scrollTop = toY(y, this.scrollTop);
    };
  Object.assign(Element.prototype, { scrollTo: scrolls((y) => y), scrollBy: scrolls((y, was) => was + y) });
  const grow = async (by: number) => {
    [from, turn] = [from + by, turn + 1];
    const cluster = first.sources["cluster"];
    Object.assign(cluster ?? {}, { data_at: NOW + 60 * turn, tag: String(turn) });
    answers["/api/state"] = json({ ...first, now: NOW + 60 * turn });
    fireEvent(window, new Event("online"));
    await waitFor(() => {
      expect(lines().at(-1)?.textContent).toBe(`${turn} %`);
    });
  };
  const box = sheet() as Element;
  Object.defineProperties(box, {
    scrollHeight: { value: 200, configurable: true },
    clientHeight: { value: 60, configurable: true },
  });
  box.scrollTop = 80; // higher
  fireEvent.scroll(box);
  const read = lines()[4];
  expect(read?.textContent).toBe("step 4");
  await grow(3);
  expect(box.scrollTop).toBe(20);
  expect(lines()[1]).toBe(read);
  box.scrollTop = 140;
  fireEvent.scroll(box);
  await grow(1);
  expect(box.scrollTop).toBe(200); // the browser stops it at the end
  rect.mockRestore();
  Object.defineProperty(Element.prototype, "scrollTo", usual);
});

it("goes once to the row of a task that it knows", async () => {
  const moves = vi.spyOn(Element.prototype, "scrollIntoView");
  await open(state({ tasks: [task()] }), "#mistral/c0055");
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(moves).toHaveBeenCalledTimes(1);
});

it("does not offer to cancel a job when nobody knows whether it still runs", async () => {
  const first = state({ jobs: [job({ state: "running" })] });
  await open(first, "#cluster/4812");
  expect(document.body.textContent).toContain("Cancel this job");
  first.sources["cluster"] = silent(3000, first.sources["cluster"]?.data);
  await open(first, "#cluster/4812");
  expect(document.body.textContent).not.toContain("Cancel this job");
});

it("says that a text cannot be read", async () => {
  await open(state({ tasks: [task()] }), "#mistral/c0055/read");
  await waitFor(() => {
    expect(document.querySelector("dialog")?.textContent).toContain("cannot be read for now");
  });
});

it("asks for the older tasks only when a type is chosen", async () => {
  const tasks = [task(), task({ id: "c0056", kind: "Maths", title: "A bound" })];
  const first = state({ tasks });
  (first.sources["mistral"]?.data as { finished: number }).finished = 3;
  answers["/api/documents/mistral/tasks"] = json([
    ...tasks,
    task({ id: "c0001", kind: "Maths", title: "An old bound" }),
  ]);
  await open(first, "#mistral");
  expect(asked).not.toHaveBeenCalled();
  fireEvent.change(document.querySelector("select") ?? document, { target: { value: "Maths" } });
  await waitFor(() => {
    expect(document.body.textContent).toContain("An old bound");
  });
  expect(document.body.textContent).not.toContain("Keep the last point");
});

it("says that the older tasks cannot be read, and counts none of them as shown", async () => {
  const first = state({ tasks: [task()] });
  (first.sources["mistral"]?.data as { finished: number }).finished = 40;
  await open(first, "#mistral");
  fireEvent.click(button("39 more"));
  await waitFor(() => {
    expect(document.body.textContent).toContain("The older tasks cannot be read for now.");
  });
  expect(button("39 more")).toBeTruthy();
});

it("goes to the row of an older task, once it is drawn", async () => {
  const first = state({ tasks: [task()] });
  (first.sources["mistral"]?.data as { finished: number }).finished = 2;
  answers["/api/documents/mistral/tasks"] = json([task(), task({ id: "c0001", title: "An old bound" })]);
  const shown: string[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    shown.push(this.getAttribute("data-id") ?? "");
  });
  await open(first, "#mistral/c0001");
  await waitFor(() => {
    expect(shown).toEqual(["c0001"]);
  });
  expect(document.querySelector<HTMLDetailsElement>("[data-id='c0001']")?.open).toBe(true);
});

it("names an older task in its sheet", async () => {
  const first = state({ tasks: [task()] });
  (first.sources["mistral"]?.data as { finished: number }).finished = 2;
  answers["/api/documents/mistral/tasks"] = json([task(), task({ id: "c0001", title: "An old bound" })]);
  answers["/api/documents/mistral/c0001"] = () => new Response("# Result\n\nThe bound holds.");
  await open(first, "#mistral/c0001/read");
  await waitFor(() => {
    expect(document.querySelector("dialog h2")?.textContent).toBe("An old bound");
  });
  expect(document.querySelector("dialog")?.textContent).toContain("The bound holds.");
});

it("opens in the sheet a short patch that has many lines around it", async () => {
  const file = (n: number) =>
    `diff --git a/f${n} b/f${n}\n--- a/f${n}\n+++ b/f${n}\n@@ -1,6 +1,7 @@\n${" same\n".repeat(6)}+new\n`;
  const result = { kind: "patch" as const, files: 10, added: 10, removed: 0, words: 0 };
  const patch = Array.from({ length: 10 }, (_, n) => file(n)).join("");
  answers["/api/documents/mistral/c0055"] = () => new Response(patch);
  await open(state({ tasks: [task({ result })] }), "#mistral/c0055");
  await waitFor(() => {
    expect(document.body.textContent).toContain("Read all 10 files");
  });
});

it("does not show its own old copy as new", async () => {
  vi.setSystemTime((NOW + 3 * 3600) * 1000); // the browser opened a page that it had kept
  answers["/api/state"] = () => new Error("offline");
  await open(state());
  await waitFor(() => {
    expect(title()).toBe("No connection to the VPS");
  });
  expect(document.body.textContent).toContain("Updated 3 h ago. The page tries again")
});

it("goes from the look of the system to day, night and back, one press at a time", async () => {
  await open(state());
  const look = () => {
    const button = document.querySelector<HTMLButtonElement>("[title^='Colours']");
    if (!button) throw new Error("no button");
    return button;
  };
  const kept = () => asked.mock.calls.filter(([method]) => method === "PUT").map(([, path]) => path);
  let accept: (answer: Response) => void = () => undefined;
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", (path: string, options?: RequestInit) => {
    void fetch(path, options);
    return path === "/api/theme/light"
      ? new Promise((resolve) => {
          accept = resolve;
        })
      : Promise.resolve(new Response(""));
  });
  expect(look().title).toBe("Colours: as the system");
  for (const name of ["day", "night"]) {
    fireEvent.click(look());
    await waitFor(() => {
      expect(look().title).toBe(`Colours: ${name}`);
    });
  }
  expect(document.documentElement.dataset["theme"]).toBe("dark");
  expect(kept()).toEqual(["/api/theme/light"]); // the second one waits for the first one
  accept(new Response(""));
  await waitFor(() => {
    expect(kept()).toEqual(["/api/theme/light", "/api/theme/dark"]);
  });
  fireEvent.click(look());
  await waitFor(() => {
    expect(look().title).toBe("Colours: as the system");
  });
  expect(document.documentElement.dataset["theme"]).toBeUndefined();
  await open(state(), "#server");
  expect(document.querySelector(".ft .fresh")).toBeNull();
  expect(look().title).toBe("Colours: as the system");
});

it("does not count as running the jobs of a server that is away", async () => {
  const next = state({ jobs: [job({ state: "running" }), job({ id: "2", host: "fir", state: "running" })] });
  const data = next.sources["cluster"]?.data as ClusterData;
  const [host] = data.hosts;
  if (!host) throw new Error("no host");
  data.hosts.push({ ...host, id: "fir", name: "Fir", state: "silent", since: NOW - 60, lost_at: NOW - 7200 });
  Object.assign(data, { running: 1, lost: 1 });
  await open(next);
  expect(document.body.textContent).toContain("Running1, no news of 1");
  await open(next, "#cluster");
  expect(title()).toBe("1 job running");
  const groups = [...document.querySelectorAll(".grp .gh h2")].map(({ textContent }) => textContent);
  expect(groups).toEqual(["Connection 1", "Running 1", "No news 1"]);
});

it("marks the budget of a server that is away", async () => {
  const next = state({ jobs: [job({ state: "running" })] });
  const data = next.sources["cluster"]?.data as ClusterData;
  data.hosts = data.hosts.map((host) => ({ ...host, state: "silent", lost_at: NOW - 7200 }));
  data.hosts.push({ ...(data.hosts[0] as ClusterData["hosts"][number]), id: "fir", state: "ok", lost_at: null });
  Object.assign(data, { running: 0, lost: 1 });
  await open(next, "#cluster");
  expect(document.querySelector(".lead")?.textContent).toBe("33+ of 70 GPU-h used");
  expect(document.querySelector("aside")?.textContent).toContain("Values from 2 h ago");
});

it("does not let time pass on what it does not know any more", async () => {
  const next = state({ jobs: [job({ state: "running", at: NOW - 3600, ran: null })] });
  await open(next, "#cluster");
  expect(document.body.textContent).toContain("1 h of 6 h");
  answers["/api/state"] = () => null;
  sleep(6);
  await vi.advanceTimersByTimeAsync(2100);
  expect(title()).toBe("No connection");
  expect(document.title).toBe("VPS");
  expect(document.body.textContent).toContain("was running");
  expect(document.body.textContent).toContain("Was connected");
  expect(document.body.textContent).not.toContain("7 h");
  location.hash = "#server";
  dispatchEvent(new PopStateEvent("popstate"));
  await vi.advanceTimersByTimeAsync(1000);
  const plot = document.querySelector(".plot")?.textContent ?? "";
  expect(plot).not.toContain("Now");
  expect(document.querySelector(".val small")?.textContent).not.toContain("now");
});

it("finds again what was opened on the page before", async () => {
  const jobs = Array.from({ length: 12 }, (_, i) => job({ id: String(i), has_log: false }));
  await open(state({ jobs }), "#cluster");
  fireEvent.click(button("4 more"));
  fireEvent.click(document.querySelector("[data-id='3'] summary") ?? document);
  fireEvent.click(document.querySelector("nav a[href='#agents']") ?? document);
  const { state: left } = history as { state: { y: number } };
  expect(left.y).toBe(0);
  history.replaceState(null, "", "#cluster");
  dispatchEvent(new PopStateEvent("popstate", { state: { y: 0, kept: { open: ["3"], longer: [["failed", 20]] } } }));
  expect(document.querySelectorAll("details[data-id]")).toHaveLength(12);
  expect(document.querySelector<HTMLDetailsElement>("[data-id='3']")?.open).toBe(true);
  // The buttons of the browser do not say when they are used: what is opened is written at once.
  fireEvent.click(document.querySelector("[data-id='4'] summary") ?? document);
  expect((history.state as { kept: object }).kept).toEqual({ open: ["3", "4"], longer: [["failed", 20]] });
});

it("does not say that there is no error when one is told above", async () => {
  const down = alert({ id: "server:unit:x", domain: "server", title: "x is down", link: "server" });
  answers["/api/history"] = json({ past: [] });
  await open(state({ alerts: [down] }), "#server");
  await waitFor(() => {
    expect(document.body.textContent).toContain("Nothing else in this period.");
  });
});

it("keeps the place of the page under a sheet", async () => {
  const jobs = [job(), job({ id: "4813" })];
  await open(state({ jobs }), "#cluster/4812");
  const moves = vi.spyOn(Element.prototype, "scrollIntoView");
  fireEvent.click(document.querySelector("nav a[href='#cluster']") ?? document);
  location.hash = "#cluster/4813/read";
  dispatchEvent(new PopStateEvent("popstate", { state: null }));
  moves.mockClear();
  const scrolls = vi.fn();
  vi.stubGlobal("scrollTo", scrolls);
  history.replaceState(null, "", "#cluster/4812");
  dispatchEvent(new PopStateEvent("popstate", { state: null }));
  expect(moves).not.toHaveBeenCalled();
  expect(scrolls).not.toHaveBeenCalled();
});

it("counts the jobs that it does not list", async () => {
  const first = state({ jobs: [job({ state: "pending" })] });
  (first.sources["cluster"]?.data as { pending: number }).pending = 640;
  await open(first, "#cluster");
  expect(document.body.textContent).toContain("Pending 640");
  expect(document.body.textContent).toContain("639 more are not listed here.");
});

it("says that the past and the curves cannot be read", async () => {
  await open(state(), "#server");
  await waitFor(
    () => {
      expect(document.body.textContent).toContain("The past values cannot be read for now.");
    },
    { timeout: 3000 },
  );
  expect(document.body.textContent).toContain("They cannot be read for now.");
});

it("does not add the same page twice to the history of the browser", async () => {
  await open(state(), "#server");
  const { length } = history;
  fireEvent.click(document.querySelector("nav a[href='#server']") ?? document);
  expect(history.length).toBe(length);
});

it("goes from page to page, and back", async () => {
  await open(state());
  fireEvent.click(document.querySelector("nav a[href='#server']") ?? document);
  expect(document.querySelector("nav [aria-current]")?.textContent).toBe("Server");
  history.back();
  await waitFor(() => {
    expect(document.querySelector("nav [aria-current]")?.textContent).toBe("Home");
  });
});

it.each(["#cluster/none/read", "#mistral/none", "#server/none/read", "#agents/none", "#nothing"])(
  "opens %s, an address that leads nowhere",
  async (hash) => {
    await open(state(), hash);
    expect(title()).toBeTruthy();
  },
);

it.each([
  ["#cluster/99", "Job 99 is not listed any more."],
  ["#mistral/none", "Task none is not listed any more."],
])("says that what %s was about is gone", async (hash, words) => {
  await open(state(), hash);
  expect(document.body.textContent).toContain(words);
});

it("tells a source that does not answer", async () => {
  const last = state().sources;
  const sources = {
    mistral: silent(840, last["mistral"]?.data),
    server: silent(300, last["server"]?.data),
  };
  await open(state({ sources }));
  expect(title()).toBe("No answer from Mistral and Server");
  expect(document.querySelector(".mistral.stale")?.textContent).toContain("No answer for 14 min");
  expect(document.querySelector(".server.stale")?.textContent).toContain("67 %");
});

it("shows every page when nothing was ever read", async () => {
  const none = { state: "missing" as const, error: null, data_at: null, tag: "", same: false, data: null };
  const names = ["cluster", "mistral", "claude", "codex", "server"];
  const sources = Object.fromEntries(names.map((name) => [name, none]));
  await open(state({ sources }));
  for (const link of document.querySelectorAll("nav a")) {
    fireEvent.click(link);
    expect(title()).toBeTruthy();
  }
});

it("says that the server does not answer, or refuses this device", async () => {
  answers["/api/state"] = () => new Error("offline");
  await open(null);
  await waitFor(() => {
    expect(document.body.textContent).toBe("No connection to the VPS");
  });
  answers["/api/state"] = () => new Response("", { status: 403 });
  await open(null);
  await waitFor(() => {
    expect(document.body.textContent).toBe("This device is not allowed");
  });
});

// Where a press leads

const link = (href: string) => document.querySelector(`a[href='${href}']`);
const goTo = (page: string) => {
  fireEvent.click(document.querySelector(`nav a[href='#${page}']`) ?? document);
};

it("goes back to the top when the page is already there", async () => {
  await open(state({ jobs: [job()] }), "#cluster/4812");
  const moves = vi.fn();
  vi.stubGlobal("scrollTo", moves);
  goTo("cluster");
  expect(moves).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  expect(location.hash).toBe("#cluster");
});

it("goes back to where the page was left, also inside a page", async () => {
  await open(state({ jobs: [job(), job({ id: "4813" })] }), "#cluster");
  const moves = vi.fn();
  vi.stubGlobal("scrollTo", moves);
  const rows = vi.spyOn(Element.prototype, "scrollIntoView").mockReturnValue(undefined);
  Object.assign(window, { scrollY: 120 });
  const row = Object.assign(document.createElement("a"), { href: "#cluster/4813" });
  document.querySelector("main")?.append(row);
  fireEvent.click(row);
  expect(rows).toHaveBeenCalledTimes(1);
  expect(moves).not.toHaveBeenCalled();
  Object.assign(window, { scrollY: 700 });
  history.back();
  await waitFor(() => {
    expect(moves).toHaveBeenCalledWith(0, 120);
  });
  expect(rows).toHaveBeenCalledTimes(1);
  Object.assign(window, { scrollY: 0 });
});

it("says nothing about the page under the output of a command", async () => {
  await open(state(), "#cluster/output/read");
  expect(document.body.textContent).not.toContain("not listed any more");
});

it("does not say that a job still runs when nobody knows", async () => {
  const first = state();
  const { data } = first.sources["cluster"] ?? {};
  first.sources["cluster"] = silent(3000, data);
  const running: PastJob = {
    ...{ id: "4812", name: "train", campaign: "scaling", host: "trillium", state: "running", note: null },
    ...{ exit_code: null, attempt: 1, gpus: 1, limit: 86400, sent: NOW - 6000, ended: null, ran: 3000 },
  };
  answers["/api/documents/cluster/jobs"] = json([running]);
  await open(first, "#history/jobs");
  await waitFor(() => {
    expect(document.body.textContent).toContain("Was running");
  });
  expect(document.body.textContent).not.toContain("50 min");
});

it("puts what is changed in the settings over what another device has saved", async () => {
  const first = state();
  let [saved, isRefused] = [first.settings, true];
  const orders: { settings: typeof saved; old: typeof saved }[] = [];
  answers["/api/state"] = () => new Response(JSON.stringify({ ...first, settings: saved }));
  const give = (value: object) => new Response(JSON.stringify(value));
  vi.stubGlobal("navigator", Object.assign(navigator, {
    credentials: {
      get: () => {
        const empty = new ArrayBuffer(1);
        return Promise.resolve({ id: "a", response: { clientDataJSON: empty, authenticatorData: empty, signature: empty } });
      },
    },
  }));
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", (path: string, how: { body?: string } = {}) => {
    if (path !== "/api/control") return fetch(path, how);
    const { name, args } = JSON.parse((JSON.parse(how.body ?? "") as { command: string }).command) as { name: string; args: (typeof orders)[0] };
    if (name === "challenge") return Promise.resolve(give({ ok: true, data: { number: "1", passkeys: ["YQ"] } }));
    if (name !== "settings.save") return Promise.resolve(give({ ok: true, data: { passkeys: [], passes: [] } }));
    orders.push(args);
    if (!isRefused) saved = args.settings;
    return Promise.resolve(give(isRefused ? { ok: false, error: "Another device has just changed them." } : { ok: true, data: null }));
  });
  await open(first, "#settings");
  await waitFor(() => {
    expect(document.querySelector(".pg.settings")).not.toBeNull();
  });
  const value = (name: string) =>
    [...document.querySelectorAll(".steps")].find((one) => one.innerHTML.includes(name))?.querySelector("output")?.textContent;
  const more = (name: string) => {
    fireEvent.click(document.querySelector(`[aria-label="${name}: more"]`) ?? document);
  };
  const { phone_text, mac_text, hours } = first.settings;
  more("Text on the iPhone");
  saved = { ...first.settings, mac_text: mac_text + 3 }; // on the Mac, and nobody knows it here
  fireEvent.click(button("Save"));
  const press = async () => {
    await waitFor(() => {
      expect(document.querySelector<HTMLButtonElement>(".win .main")?.disabled).toBe(false);
    });
    fireEvent.click(document.querySelector(".win .main") ?? document);
  };
  await press();
  await waitFor(() => {
    expect(document.querySelector(".win")?.textContent).toContain("Another device has just changed them.");
  });
  // Both are there, and the same button now sends them.
  expect([value("Text on the iPhone"), value("Text on the Mac")]).toEqual([`${phone_text + 1} px`, `${mac_text + 3} px`]);
  expect(document.querySelector(".save")?.textContent).toContain("Not saved yet");
  isRefused = false;
  await press();
  await waitFor(() => {
    expect(document.querySelector(".save")).toBeNull();
  });
  expect(orders.at(-1)).toEqual({
    settings: { ...first.settings, phone_text: phone_text + 1, mac_text: mac_text + 3 },
    old: { ...first.settings, mac_text: mac_text + 3 },
  });
  // What is changed while the last ones leave stays, and is not told as coming from elsewhere.
  more("Text on the Mac");
  fireEvent.click(button("Save"));
  const click = press();
  await click;
  more("Text on the Mac");
  await waitFor(() => {
    expect(orders).toHaveLength(3);
  });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(value("Text on the Mac")).toBe(`${mac_text + 5} px`);
  expect(document.querySelector(".save")?.textContent).toContain("Not saved yet");
  fireEvent.click(button("Undo"));
  expect(value("Text on the Mac")).toBe(`${mac_text + 4} px`);
  // The same one on both: it is said, and nothing written here is lost.
  more("Hours");
  saved = { ...saved, hours: hours + 5 };
  fireEvent(window, new Event("online"));
  await waitFor(() => {
    expect(document.querySelector(".save")?.textContent).toContain("Also changed elsewhere");
  });
  expect(value("Hours")).toBe(`${hours + 1} hours`);
  fireEvent.click(button("Undo"));
  expect(value("Hours")).toBe(`${hours + 5} hours`);
  more("Hours");
  expect(document.querySelector(".save")?.textContent).toContain("Not saved yet");
});

it("goes back with the edge of the screen as with the button", async () => {
  await open(state(), "#home");
  goTo("server");
  history.replaceState(null, "", "#home");
  const swipe = Object.assign(new PopStateEvent("popstate"), { hasUAVisualTransition: true });
  dispatchEvent(swipe);
  expect(document.querySelector("nav [aria-current]")?.textContent).toBe("Home");
});

it("gives an address to each part of History, and comes back", async () => {
  await open(state(), "#history");
  const chosen = () => document.querySelector(".tabs [aria-pressed=true]")?.textContent;
  expect(chosen()).toBe("Alerts");
  fireEvent.click(button("Commands"));
  expect([location.hash, chosen()]).toEqual(["#history/actions", "Commands"]);
  history.back();
  await waitFor(() => {
    expect([location.hash, chosen()]).toEqual(["#history", "Alerts"]);
  });
});

it("puts a message away with a press", async () => {
  await open(state({ alerts: [alert()] }));
  answers["/api/seen/"] = () => null;
  fireEvent.click(button("Seen"));
  fireEvent.click(document.querySelector(".toast span") ?? document);
  expect(document.querySelector(".toast")).toBeNull();
  expect(title()).toBe("Nothing new"); // the alert stays seen
});

it("leads from an alert to what says more about it, and to nothing else", async () => {
  const alerts = [
    alert({ id: "server:storage", domain: "server", title: "Storage is almost full", link: "server" }),
    alert({ id: "cluster:trillium", title: "Trillium asks for a login", link: "cluster", group: "" }),
  ];
  await open(state({ alerts }));
  expect(link("#server/usage")?.textContent).toBe("Storage is almost full");
  expect(link("#cluster")).not.toBeNull();
  fireEvent.click(link("#server/usage") ?? document);
  expect(document.querySelector("[data-id=usage]")).not.toBeNull();
  goTo("cluster");
  const row = [...document.querySelectorAll(".als li")].find((li) => li.textContent.includes("Trillium"));
  expect(row?.querySelector("a")).toBeNull(); // its page has nothing to add
  expect(row?.querySelector("b")?.textContent).toBe("Trillium asks for a login");
});

it("keeps open the command that moves in the settings", async () => {
  const first = state();
  first.settings.commands = ["one", "two", "three"].map((name) => ({ name, text: `run ${name}`, runs: true }));
  await open(first, "#settings");
  await waitFor(() => {
    expect(document.querySelectorAll(".cmdrow")).toHaveLength(3);
  });
  const names = () =>
    [...document.querySelectorAll<HTMLDetailsElement>(".cmdrow")].map(
      (row) => `${row.querySelector("b")?.textContent ?? ""}${row.open ? " open" : ""}`,
    );
  fireEvent.click(document.querySelectorAll(".cmdrow summary")[2] ?? document);
  fireEvent.click(button("Move up"));
  expect(names()).toEqual(["one", "three open", "two"]);
  fireEvent.click(button("Undo"));
  expect(names()).toEqual(["one", "two", "three open"]);
  fireEvent.click(button("Move up"));
  fireEvent.click(button("Move up"));
  expect(names()).toEqual(["three open", "one", "two"]);
  fireEvent.click(button("Remove"));
  expect(names()).toEqual(["one", "two"]);
  fireEvent.click(document.querySelector("[aria-label='New command']") ?? document);
  expect(names()).toEqual(["one", "two", "New command open"]);
  // During the press itself, or a phone would not open its keyboard.
  expect(document.activeElement).toBe(document.querySelector(".cmdrow:last-of-type input"));
  // Pressed again while it is still empty, and closed: the same one.
  fireEvent.click(document.querySelector(".cmdrow:last-of-type summary") ?? document);
  fireEvent.click(document.querySelector("[aria-label='New command']") ?? document);
  expect(names()).toEqual(["one", "two", "New command open"]);
});

it.each([
  ["a phone", true, "Share"],
  ["a computer", false, "Download"],
])("gives a long text to %s", async (_, isPhone, name) => {
  const calm = matchMedia;
  vi.stubGlobal("matchMedia", (query: string) =>
    Object.assign(calm(query), query.includes("coarse") ? { matches: isPhone } : {}),
  );
  const share = vi.fn<(what: { files: File[] }) => Promise<void>>().mockResolvedValue(undefined);
  Object.assign(navigator, { share, canShare: () => true });
  Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
  answers["/api/documents/cluster/4812"] = () => new Response("step 1\nKilled");
  await open(state({ jobs: [job()] }), "#cluster/4812/read");
  await waitFor(() => {
    fireEvent.click(button(name));
  });
  expect(share.mock.calls.map(([{ files }]) => files[0]?.name)).toEqual(isPhone ? ["4812.log"] : []);
});
