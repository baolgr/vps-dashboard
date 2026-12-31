/** What the user does: go to a page, open a long text, hide an alert, send a command. */

import type { ComponentChildren } from "preact";
import { ask } from "../api/dashboard";
import { mark, readMore, refresh } from "../api/store";
import type { Challenge, Job } from "../api/types";
import { hashOf, parseRoute, tabOf, TABS, type Route } from "../model/pages";
import type { AlertItem } from "../model/status";
import { num } from "../ui/format";
import { keep, restore, type Kept } from "../ui/kept";
import { setIcons } from "./icons";
import { show, turn } from "./motion";
import { atOnce, isStill } from "./still";
import { setTheme, type Theme } from "./theme";

export interface Toast {
  text: string;
  undo?: AlertItem;
  action?: { name: string; run: () => void };
}

/** What a window asks before a command leaves. */
export interface Confirm {
  kind: "confirm";
  title: string;
  text?: ComponentChildren;
  /** What stops, and what goes on. */
  stops?: string[];
  goes?: string[];
  button: string;
  /** The words of the button that sends nothing. */
  keep?: string;
  isGrave?: boolean;
  /** Face ID, or Touch ID. */
  isSigned?: boolean;
  send: (challenge: Challenge | null) => Promise<unknown>;
  /** Told at the bottom of the page. */
  done: string;
  /** The row that waits for the effect, and what it says until then. */
  mark?: [id: string, words: string];
}

export type Window =
  | Confirm
  | { kind: "retry"; job: Job }
  | { kind: "budget"; name: string | null }
  | { kind: "task" }
  /** A form that comes with its page. */
  | { kind: "form"; form: () => ComponentChildren };

/** A text that is not on the server any more, or never was: what a command printed. */
export interface Told {
  title: string;
  about: string;
  text: string;
}

export const view: {
  route: Route;
  toast: Toast | null;
  window: Window | null;
  told: Told | null;
  hasPalette: boolean;
  /** The terminal that comes from the top of a page. */
  quick: "open" | "leaving" | null;
} = {
  route: parseRoute(""),
  toast: null,
  window: null,
  told: null,
  hasPalette: false,
  quick: null,
};

/** Commands on their way: the data that show their effect come a little later. */
const sent = new Map<string, { words: string; until: number }>();

export const sentWords = (id: string): string | null => {
  const found = sent.get(id);
  return found && found.until > Date.now() ? found.words : null;
};

let draw: () => void = () => undefined;
/** After a change that does not come from the data of the site. */
export const redraw = () => {
  draw();
};
let timer = 0;
/** The page before this one, in the history of the browser, is the one under the sheet. */
let opened = false;
/** And it is on its way. */
let isBack = false;

/** What the history of the browser holds of a page: how far it was scrolled, and what was open. */
interface Place {
  y?: number;
  kept?: Kept;
}
/** Of this page, as it is: it may be loaded again, by the user, by us for a new version, or by Safari
 * when it has needed its memory. */
export function keepPlace() {
  history.replaceState({ y: scrollY, kept: keep() }, "");
}

export function begin(drawPage: () => void) {
  draw = drawPage;
  history.scrollRestoration = "manual";
  view.route = parseRoute(location.hash);
  const { y: last = 0, kept: before } = (history.state ?? {}) as Place;
  restore(before);
  addEventListener("popstate", ({ state, hasUAVisualTransition }) => {
    opened = isBack = false;
    const { y = 0, kept } = (state ?? {}) as Place;
    const goThere = () => {
      change(parseRoute(location.hash), y, true, kept);
    };
    if (hasUAVisualTransition) atOnce(goThere);
    else goThere();
  });
  document.addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.defaultPrevented) return;
    const link = (event.target as Element).closest('a[href^="#"]');
    if (!link) return;
    event.preventDefault();
    const next = parseRoute(link.getAttribute("href") ?? "");
    const isHere = !!link.closest("nav") && next.page === view.route.page;
    go(next);
    // As in any app, the name of the page that is already there goes back to its top.
    if (isHere) toTop();
  });
  draw();
  reveal(last);
  wanted = last;
  for (const type of ["pointerdown", "touchstart", "wheel", "keydown"]) {
    addEventListener(type, forgetPlace, { once: true, passive: true });
  }
}

/** Where the page was left, until it is long enough to go there: a list may still be on its way. */
let wanted = 0;
const forgetPlace = () => {
  wanted = 0;
};
/** After a drawing that may have brought it, as long as the user has done nothing. */
export function findPlace() {
  if (wanted) scrollTo(0, wanted);
  if (scrollY >= wanted) forgetPlace();
}

const howToScroll = () => (isStill() ? "auto" : "smooth");
const toTop = () => {
  scrollTo({ top: 0, behavior: howToScroll() });
};

export function go(next: Route) {
  if (hashOf(next) === hashOf(view.route)) {
    if (next.item) reveal(null);
    else toTop();
    return;
  }
  const y = next.page === view.route.page ? scrollY : 0;
  keepPlace();
  history.pushState({ y }, "", hashOf(next));
  opened = next.reading;
  change(next, y);
}

export function openText(told: Told) {
  view.told = told;
  go({ page: view.route.page, item: "output", reading: true });
}

export function openWindow(next: Window | null) {
  view.window = next;
  draw();
}

// Longer than the pause of the slowest collector: by then the page has the effect of the command.
const MARK_MS = 240_000;

/** The command was accepted. `from`: the window that has sent it, and not one opened since. */
export function finish({ done, mark }: Pick<Confirm, "done" | "mark">, from?: Window | null) {
  if (mark) sent.set(mark[0], { words: mark[1], until: Date.now() + MARK_MS });
  if (view.window === from) view.window = null;
  tell(done ? { text: done } : null);
  void refresh();
}

/** The choices go one after the other: two quick presses must not arrive in the other order. */
let choices = Promise.resolve();

export function chooseTheme(next: Theme) {
  const { page } = view.route;
  show(
    () => {
      setTheme(next);
      setIcons();
      draw();
    },
    page,
    page,
  );
  // Kept by the server in a cookie: Safari forgets after 7 days what a page keeps by itself.
  choices = choices.then(async () => {
    await ask(`/api/theme/${next}`, 8, "PUT").catch(() => undefined);
  });
}

const placeOfTab = ({ page, item }: Route) =>
  page === "history" ? TABS.findIndex(({ id }) => id === tabOf(item)) : 0;

/** `isReturn`: with the buttons of the browser, to where the page was left. */
function change(next: Route, y: number, isReturn = false, kept?: Kept) {
  forgetPlace();
  view.window = null;
  view.hasPalette = false;
  if (next.page === "terminal") view.quick = null;
  const last = view.route;
  view.route = next;
  if (next.page === last.page) {
    const side = Math.sign(placeOfTab(next) - placeOfTab(last));
    if (side) {
      turn(() => {
        draw();
        scrollTo(0, y);
      }, side);
      return;
    }
    draw();
    // Under a long text, the page has not moved.
    if (next.reading || last.reading) return;
    if (isReturn) scrollTo(0, y);
    else if (next.item && next.item !== last.item) reveal(null);
    return;
  }
  restore(kept);
  if (next.page === "server" || next.page === "history") void readMore();
  show(
    () => {
      draw();
      reveal(y);
      document.querySelector("h1")?.focus({ preventScroll: true });
    },
    last.page,
    next.page,
  );
}

/** Shows what the address names, a row or a part of the page, or the place where the page was left.
 * `null`: the page is already there. */
export function reveal(y: number | null) {
  const { item } = view.route;
  const found = item
    ? document.querySelector<HTMLElement>(`#app [data-id="${CSS.escape(item)}"]`)
    : null;
  if (!found || y) {
    if (y !== null) scrollTo(0, y);
    return;
  }
  // The start of what is higher than the screen says what it is about.
  const isRow = found.matches("details, li") && found.offsetHeight < innerHeight - 150;
  const behavior = y === null ? howToScroll() : "auto";
  found.scrollIntoView({ block: isRow ? "center" : "start", behavior });
  const light = { duration: 1600, easing: "ease-out", pseudoElement: "::before" };
  (found.querySelector(":scope > summary") ?? found).animate({ opacity: [1, 1, 0] }, light);
}

export function closeSheet() {
  if (!view.route.reading || isBack) return; // pressed twice
  if (opened) {
    isBack = true;
    history.back();
    return;
  }
  // The address was opened as it is: there is no page behind to go back to.
  const route = { ...view.route, reading: false };
  history.replaceState(null, "", hashOf(route));
  change(route, scrollY);
}

/** Seconds. */
const TOLD = 6;

export const announce = (toast: Toast) => {
  tell(toast);
};

function tell(toast: Toast | null) {
  clearInterval(timer);
  view.toast = toast;
  if (toast) {
    let left = TOLD;
    // It waits under a window: what it says would never be read.
    timer = window.setInterval(() => {
      if (!document.querySelector("dialog[open]") && !--left) tell(null);
    }, 1000);
  }
  draw();
}

/** A short message at the bottom of the page. */
export const say = (text: string) => {
  tell({ text });
};
export const hush = () => {
  tell(null);
};

export async function setSeen(alert: AlertItem, seen: boolean): Promise<void> {
  if (view.route.reading) closeSheet();
  const { page } = view.route;
  let saved = Promise.resolve("");
  show(
    () => {
      saved = mark(alert.ids, seen);
      const count = alert.ids.length;
      const text = count > 1 ? `${num(count)} marked as seen` : "Marked as seen";
      tell(seen ? { text, undo: alert } : null);
    },
    page,
    page,
  );
  const next = document.querySelector<HTMLElement>(".als button, .tick") ?? document.querySelector("h1");
  next?.focus({ preventScroll: true });
  const problem = await saved;
  if (problem) tell({ text: `Not saved: ${problem}` });
}
