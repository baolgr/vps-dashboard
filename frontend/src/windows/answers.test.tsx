/** What becomes of a window, and of what is written in it, while its command is on its way. */

import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { merge } from "../api/dashboard";
import type { Budgets, Offer } from "../api/types";
import { parseRoute } from "../model/pages";
import { job, SCALING, state } from "../test/state";

type Control = typeof import("../app/control");
let control: Control;
const place = document.createElement("main");

/** What the page has sent and nobody has answered yet. */
let sent: { name: string; answer: (data: unknown) => Promise<void>; refuse: (why: string) => Promise<void> }[];
let budgets: Budgets;
/** Whether the server can be reached. */
let isThere: boolean;
let numbers: number;
const OFFER: Offer = { projects: ["notes"], roles: [{ id: "a", model: "large" }], max_cents: 60, max_minutes: 15 };

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  sent = [];
  isThere = true;
  numbers = 0;
  const settings = [SCALING, { ...SCALING, name: "lora", gpu_hours: 200 }];
  budgets = { hosts: [{ id: "trillium", name: "Trillium" }], settings, deleted: [] };
  const known: Record<string, unknown> = {
    "mistral.offer": OFFER,
    "budget.check": { wrong: {}, refusal: null, was_tried: true },
  };
  vi.stubGlobal("fetch", (_: string, { body = "" }: { body?: string } = {}) => {
    if (!body) return new Promise(() => undefined); // the state of the site
    const { name } = JSON.parse((JSON.parse(body) as { command: string }).command) as { name: string };
    const made = (value: object) => ({ ok: true, status: 200, json: () => Promise.resolve(value) });
    const isSmall = name in known || name === "budgets" || name === "challenge";
    if (isSmall && !isThere) return Promise.reject(new TypeError("no network"));
    const challenge = { number: String(name === "challenge" ? ++numbers : 0), passkeys: ["a"] };
    const data = { budgets, challenge }[name] ?? known[name];
    if (data) return Promise.resolve(made({ ok: true, data }));
    return new Promise((resolve) => {
      const say = (value: object) =>
        act(async () => {
          resolve(made(value));
          await new Promise((done) => setTimeout(done));
        });
      sent.push({
        name,
        answer: (data) => say({ ok: true, data }),
        refuse: (error) => say({ ok: false, error }),
      });
    });
  });
  document.body.replaceChildren(place);
  history.replaceState(null, "", "#cluster");
  control = await import("../app/control");
  const { Windows } = await import("./Window");
  const d = merge(state(), null);
  control.begin(() => {
    render(<Windows d={d} />, place);
  });
});
afterEach(() => {
  void act(() => {
    render(null, place);
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** What the user does, then what it brings. */
async function after(does: () => void) {
  await act(does);
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
}
const open = (window: Parameters<Control["openWindow"]>[0]) =>
  after(() => {
    control.openWindow(window);
  });
const box = () => place.querySelector("dialog") as HTMLDialogElement;
async function press(words: string) {
  const found = [...place.querySelectorAll("button")].find(({ textContent }) => textContent === words);
  if (!found) throw new Error(`No button "${words}": ${box().textContent}`);
  await after(() => {
    found.click();
  });
}
async function write(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  await after(() => {
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const restart = async (): Promise<Parameters<Control["openWindow"]>[0]> => {
  const { run } = await import("../api/control");
  const send = () => run("server.restart", {});
  return { kind: "confirm", title: "Restart the server?", button: "Restart", send, done: "It restarts" };
};
const taskField = () => box().querySelector("textarea") as HTMLTextAreaElement;

it("is only closed by its own answer", async () => {
  const { backUp } = await import("../app/orders");
  void backUp();
  await open(await restart());
  await sent[0]?.answer(null);
  expect([box().open, control.view.toast?.text]).toEqual([true, "The backup has started"]);

  await press("Restart");
  await press("Close"); // it is on its way: too late to cancel it
  expect(box().open).toBe(false);
  await open({ kind: "task" });
  await write(taskField(), "a new one");
  await sent[1]?.answer(null);
  expect([box().open, control.view.toast?.text]).toEqual([true, "It restarts"]);
  expect(taskField().value).toBe("a new one");
});

it("tells a refusal also once it is closed", async () => {
  await open(await restart());
  await press("Restart");
  await sent[0]?.refuse("Something holds it");
  expect(box().textContent).toContain("Something holds it");
  expect(control.view.toast).toBeNull();
  await press("Restart");
  await press("Close");
  await sent[1]?.refuse("Something holds it");
  expect(control.view.toast?.text).toBe("Restart: Something holds it");
});

it("keeps the task that is written while the last one leaves", async () => {
  await open({ kind: "task" });
  await write(taskField(), "the first");
  await press("Give the task");
  await press("Close");
  await open({ kind: "task" });
  await write(taskField(), "the second");
  await sent[0]?.answer(null);
  expect([box().open, taskField().value]).toEqual([true, "the second"]);
  await press("Cancel");
  await open({ kind: "task" });
  expect(taskField().value).toBe("the second");
  await press("Give the task");
  await sent[1]?.answer(null);
  expect(box().open).toBe(false);
  await open({ kind: "task" });
  expect(taskField().value).toBe("");
});

const field = (name: string) => {
  const label = [...box().querySelectorAll("label")].find(({ textContent }) => textContent.startsWith(name));
  if (!label) throw new Error(`No field "${name}": ${box().innerHTML.slice(0, 600)}`);
  return label.querySelector("input") as HTMLInputElement;
};
const BACK = "What you had written is still there";

it("finds a budget again as it was written, after a swipe that has left the page", async () => {
  await open({ kind: "budget", name: "scaling" });
  expect(field("Limit").value).toBe("70");
  await write(field("Limit"), "95");
  await after(() => {
    control.go(parseRoute("#mistral")); // or back
  });
  expect(box().open).toBe(false);
  await open({ kind: "budget", name: "lora" });
  expect([field("Limit").value, box().textContent.includes(BACK)]).toEqual(["200", false]);
  await open({ kind: "budget", name: "scaling" }); // from the search, over the other one
  expect([field("Limit").value, box().textContent.includes(BACK)]).toEqual(["95", true]);
  await press("Cancel");
  await open({ kind: "budget", name: "scaling" });
  expect([field("Limit").value, box().textContent.includes(BACK)]).toEqual(["70", false]);

  // It was changed from another device in the meantime.
  await write(field("Limit"), "95");
  await open(null);
  budgets.settings = [{ ...SCALING, gpu_hours: 300 }];
  await open({ kind: "budget", name: "scaling" });
  expect([field("Limit").value, box().textContent.includes(BACK)]).toEqual(["300", false]);
});

it("forgets a budget once it is saved", async () => {
  await open({ kind: "budget", name: "scaling" });
  await write(field("Limit"), "60"); // less: no face is asked
  await vi.waitFor(() => {
    expect(box().querySelector<HTMLButtonElement>(".main")?.disabled).toBe(false);
  });
  await press("Save");
  await sent[0]?.answer(null);
  expect([box().open, control.view.toast?.text]).toEqual([false, "Budget scaling saved"]);
  await open({ kind: "budget", name: "scaling" });
  expect(box().textContent).not.toContain(BACK);
});

it("keeps a budget that is changed again while it is saved, or that is not deleted in the end", async () => {
  const main = () => box().querySelector<HTMLButtonElement>(".main");
  await open({ kind: "budget", name: "scaling" });
  await write(field("Limit"), "60");
  await vi.waitFor(() => {
    expect(main()?.disabled).toBe(false);
  });
  await press("Save");
  await write(field("Limit"), "50");
  budgets.settings = [{ ...SCALING, gpu_hours: 60 }];
  await sent[0]?.answer(null);
  await open({ kind: "budget", name: "scaling" });
  expect([field("Limit").value, box().textContent.includes(BACK)]).toEqual(["50", true]);
  await press("Delete");
  await press("Keep it");
  const { hasUnsent } = await import("../app/unsent");
  for (const isDone of [false, true]) {
    await open({ kind: "budget", name: "scaling" });
    expect(field("Limit").value).toBe("50");
    await press("Delete");
    await press("Delete it");
    expect(hasUnsent()).toBe(true);
    if (isDone) await sent.at(-1)?.answer(null);
    else await sent.at(-1)?.refuse("Something holds it");
  }
  expect(control.view.toast?.text).toBe("Budget scaling deleted");
  expect(hasUnsent()).toBe(false);
});

it("can be used again once the network is back, with what was written in it", async () => {
  const main = () => box().querySelector<HTMLButtonElement>(".main");
  const network = (isBack: boolean) =>
    after(() => {
      isThere = isBack;
      dispatchEvent(new Event("online"));
    });
  isThere = false;
  await open({ kind: "task" });
  expect(box().textContent).toContain("does not answer");
  await write(taskField(), "to do");
  expect(main()?.disabled).toBe(true);
  await network(true);
  expect(box().textContent).not.toContain("does not answer");
  expect([main()?.disabled, taskField().value]).toEqual([false, "to do"]);

  isThere = false;
  await open({ ...(await restart()), isSigned: true } as Parameters<Control["openWindow"]>[0]);
  expect([main()?.disabled, box().querySelector(".oops")?.textContent]).toEqual([
    true,
    "The VPS does not answer for now.",
  ]);
  await network(false); // not yet
  expect(main()?.disabled).toBe(true);
  await network(true);
  expect([main()?.disabled, box().querySelector(".oops")?.textContent]).toEqual([false, ""]);
  expect(numbers).toBe(1);
  await network(true); // it has what it needs
  expect(numbers).toBe(1);
  await press("Restart");
  await sent[0]?.refuse("Something holds it");
  // A number is used once: the button waits for the next one, and the refusal stays.
  expect(main()?.disabled).toBe(true);
  await after(() => undefined);
  expect([numbers, main()?.disabled]).toEqual([2, false]);
  expect(box().textContent).toContain("Something holds it");
});

it("gives more time to a job that had too little, as long as its budget has some", async () => {
  const short = { note: "out of time", limit: 36_000 };
  const chosen = () => box().querySelector("[aria-pressed=true], [aria-checked=true], :checked");
  await open({ kind: "retry", job: job({ ...short, gpus: 1 }) });
  const [first, main] = [chosen()?.textContent, box().querySelector<HTMLButtonElement>(".main")];
  expect([first, main?.disabled]).toEqual(["15 h", false]);
  await open({ kind: "retry", job: job({ ...short, gpus: 2 }) }); // 30 GPU-h, and 28 are left
  expect(box().querySelector<HTMLButtonElement>(".main")?.disabled).toBe(true);
  await open({ kind: "retry", job: job({ ...short, note: "out of memory" }) });
  expect(chosen()?.textContent).toBe("10 h");
});

it("closes what is over a page when the page changes", () => {
  control.view.hasPalette = true;
  control.go(parseRoute("#server"));
  expect(control.view.hasPalette).toBe(false);
  control.view.quick = 1 as never; // the small terminal
  control.go(parseRoute("#home"));
  expect(control.view.quick).not.toBeNull();
  control.go(parseRoute("#terminal"));
  expect(control.view.quick).toBeNull();
});

it("asks again by itself, a little later", async () => {
  isThere = false;
  await open({ kind: "budget", name: "lora" });
  isThere = true;
  await vi.waitFor(
    () => {
      expect(field("Limit").value).toBe("200");
    },
    { timeout: 4000 },
  );
});

it("tells a refusal under a window until it is read", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await open(await restart());
  control.say("The first one was refused");
  vi.advanceTimersByTime(30_000);
  expect(control.view.toast?.text).toBe("The first one was refused");
  await open(null);
  box().removeAttribute("open");
  vi.advanceTimersByTime(5000);
  expect(control.view.toast).not.toBeNull();
  vi.advanceTimersByTime(1000);
  expect(control.view.toast).toBeNull();
  vi.useRealTimers();
});

it("closes a long text once, and keeps the place of the page under it", async () => {
  const back = vi.spyOn(history, "back");
  control.go(parseRoute("#cluster/4812/read"));
  control.closeSheet();
  control.closeSheet();
  expect(back).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => {
    expect(location.hash).toBe("#cluster");
  });
  const kept = history.state as object;
  expect(kept).toMatchObject({ y: 0 });
  control.closeSheet(); // it is still under the finger while it goes down
  expect(history.state).toEqual(kept);
});
