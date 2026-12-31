/** When something opens, closes, comes or leaves, what stays on the page goes to its new place, and
 * what is read does not move: the page follows it.
 *
 * The page is laid out once, then what is already drawn moves: nothing is computed for each picture.
 * A row that opens shows its text as what is under it goes down: a box follows them, and the text
 * goes up in it by as much, so that it stays in place. */

import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { drawNow } from "./draw";
import { isStill, moves, SPRING } from "./still";

/** Milliseconds. A row that closes keeps its text until then. */
export const GLIDE = 340;
const MOVE = { duration: GLIDE, easing: SPRING };
/** Once what was there has begun to leave. */
const COMES: Keyframe[] = [
  { opacity: 0 },
  { opacity: 0, offset: 0.25, easing: "ease-out" },
  { opacity: 1 },
];
/** They have no movement of their own: what is in them moves. The city has its own. */
const HOLDS = "main, .top, header, .als, .cs, .pg, .pg > div:not([class]), .grp";
const CITY = ".sc";

export interface Part {
  element: HTMLElement;
  parent: HTMLElement | null;
  box: DOMRect;
  /** The title of an open row stays under the navigation while its text goes up. */
  top: number;
  /** What is in it and out of the screen, with its height. */
  unseen: [HTMLElement, number][];
}

const running = new Set<Animation>();

const boxOf = (element: Element) => element.getBoundingClientRect();
const topOf = (element: Element) =>
  boxOf(element.matches("details") ? (element.firstElementChild ?? element) : element).top;
const isSeen = ({ top, bottom }: DOMRect, shift = 0) => top + shift < innerHeight && bottom + shift > 0;

function unseenIn(holder: Element): Part["unseen"] {
  if (boxOf(holder).height < innerHeight) return [];
  return ([...holder.children] as HTMLElement[]).flatMap((child) => {
    const box = boxOf(child);
    if (!box.height) return [];
    return isSeen(box) ? unseenIn(child) : [[child, box.height] as [HTMLElement, number]];
  });
}

export const partOf = (element: HTMLElement): Part => ({
  element,
  parent: element.parentElement,
  box: boxOf(element),
  top: topOf(element),
  unseen: unseenIn(element),
});

function pieces(): HTMLElement[] {
  const found: HTMLElement[] = [];
  const look = (holder: Element) => {
    for (const child of holder.children as Iterable<HTMLElement>) {
      if (child.matches(HOLDS)) look(child);
      else if (!child.matches(CITY)) found.push(child);
    }
  };
  const page = document.querySelector("#app main");
  if (page) look(page);
  return found;
}
const bodies = () => [...document.querySelectorAll<HTMLElement>("#app main .bod")];
const barHeight = () => document.querySelector<HTMLElement>(".bar nav")?.offsetHeight ?? 0;

/** Never longer than the screen: what goes further is not seen, and would only go too fast. */
const wayOf = (by: number): [from: number, to: number] =>
  by < 0 ? [by, Math.min(0, by + innerHeight)] : [Math.min(by, innerHeight), 0];

const atHeight = (y: number) => `translateY(${y}px)`;
/** Goes from a height to another one, then back to its place. */
function move(element: Element, places: number[], end = () => {}) {
  const animation = element.animate({ transform: places.map(atHeight) }, MOVE);
  running.add(animation);
  animation.onfinish = () => {
    running.delete(animation);
    end();
  };
}

const fades = new WeakMap<Element, Animation>();
/** The text of a row comes, or leaves for good, from how it is seen now. */
function fade(text: HTMLElement, from: number, to: 0 | 1) {
  const last = fades.get(text);
  const now = last ? Number(getComputedStyle(text).opacity) : from;
  last?.cancel();
  text.style.opacity = to ? "" : "0";
  if (now === to) return;
  fades.set(text, text.animate({ opacity: [now, to] }, { duration: 220, easing: "ease-out" }));
}

interface Held {
  was: number;
  /** Not a number once it has left the page. */
  now: () => number;
}

/** What must not move on the screen, whatever comes or leaves above it: the title of the row that was
 * pressed, whole under the navigation, or once the page has been scrolled, what comes first there. */
function heldBy(row: HTMLElement | null | undefined, parts: Part[]): Held[] {
  const bar = barHeight();
  if (row) {
    return [{ was: Math.max(topOf(row), bar), now: () => boxOf(row).top + row.clientTop }];
  }
  if (scrollY <= 0) return [];
  return parts
    .filter(({ box }) => box.bottom > bar + 2)
    .map(({ element }) => ({
      was: boxOf(element).top,
      now: () => (element.isConnected ? boxOf(element).top : NaN),
    }));
}

/** `row`: the one that was pressed. */
export function glide(change: () => void, row?: HTMLElement | null) {
  // Where they are seen: something may still be moving.
  const before = pieces().map(partOf);
  const texts = new Map(
    bodies().map((body) => [
      body,
      { end: boxOf(body).bottom, top: boxOf(body.firstElementChild ?? body).top },
    ]),
  );
  // Where they stay.
  for (const animation of running) animation.cancel();
  running.clear();
  const held = heldBy(row, before);
  if (!isStill()) moves(GLIDE);
  drawNow(change);
  const shift = held.map(({ was, now }) => now() - was).find((by) => !isNaN(by)) ?? 0;
  if (Math.abs(shift) >= 1) scrollBy(0, shift);
  if (isStill()) return;

  const last = new Map(before.map((part) => [part.element, part]));
  for (const { element, box, top } of pieces().map(partOf)) {
    const from = last.get(element);
    if (!from) {
      if (isSeen(box)) element.animate(COMES, { duration: 260 });
      continue;
    }
    const by = from.top - top;
    const way = wayOf(by);
    if (Math.abs(by) > 1 && way.some((y) => isSeen(box, y))) move(element, way);
  }
  for (const body of bodies()) unroll(body, texts.get(body));
  vanish(ghosts(before));
  if (opened && performance.now() < opened.until) showWhole(opened.row);
}

/** The text of a row, from where it was and where its end was, to where they are: the row itself moves
 * as its title does, which stays under the navigation while the text goes. */
function unroll(body: HTMLElement, last: { end: number; top: number } | undefined) {
  const text = body.firstElementChild as HTMLElement | null;
  if (!text) return;
  body.classList.remove("rolls");
  body.style.removeProperty("visibility");
  for (const part of [body, text]) part.style.removeProperty("transform");
  const { top, bottom, height } = boxOf(body);
  const isLeaving = !!body.closest(".away");
  fade(text, last ? 1 : 0, isLeaving ? 0 : 1);
  const by = (last?.end ?? top) - (isLeaving ? top : bottom);
  // It is already all under its title.
  if (isLeaving && by < 1) body.style.visibility = "hidden";
  if (Math.abs(by) < 1) return;
  // Over the rows that take its place.
  const lift = isLeaving ? height : 0;
  const read = last ? last.top - top : 0;
  const way = wayOf(by).map((y) => y - lift);
  const back = way.map((y, i) => (isLeaving || !i ? read : 0) - y);
  if (isLeaving) {
    // It stays there until it is taken off the page.
    body.style.transform = atHeight(way[1] ?? 0);
    text.style.transform = atHeight(back[1] ?? 0);
  }
  body.classList.add("rolls");
  move(body, way, () => {
    if (!isLeaving) body.classList.remove("rolls");
  });
  move(text, back);
}

// What leaves the page

/** Safari keeps the memory of a canvas until its size is 0. */
export function release(element: Element) {
  for (const canvas of element.querySelectorAll("canvas")) canvas.width = 0;
  element.remove();
}

/** Fades, then leaves the page. The end is in its style: an animation that stays at its end is never
 * forgotten by the browser, nor what it has moved. */
export function vanish(element: HTMLElement | null, duration = 140, by = 0) {
  if (!element) return;
  element.style.opacity = "0";
  const frames = { opacity: [1, 0], ...(by && { transform: ["none", `translateX(${by}px)`] }) };
  element.animate(frames, { duration, easing: "ease-out" }).onfinish = () => {
    release(element);
  };
}

/** What is closed over the page fades, instead of leaving at once. */
export function useFading(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = box.current;
    const around = element?.parentElement;
    return () => {
      if (!element || !around || isStill()) return;
      // Once Preact has taken it off the page
      queueMicrotask(() => {
        if (element.isConnected || !around.isConnected) return;
        element.inert = true;
        element.classList.add("leaving");
        around.append(element);
        vanish(element);
      });
    };
  }, [box]);
}

/** What a change has taken off the page, put back where it was, above it, with the style that it had
 * from what was around it. The caller takes it away. */
export function ghosts(parts: Part[]): HTMLElement | null {
  const gone = parts.filter(({ element, box }) => !element.isConnected && isSeen(box));
  if (!gone.length) return null;
  const layer = document.createElement("div");
  layer.className = `${document.querySelector("#app")?.firstElementChild?.className ?? ""} last`;
  layer.inert = true;
  for (const { element, parent, box, unseen } of gone) {
    // A long page would be laid out again as a whole, for the little that is seen of it.
    for (const [part, height] of unseen) {
      part.replaceChildren();
      part.style.height = `${height}px`;
    }
    Object.assign(element.style, {
      position: "absolute",
      margin: "0",
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
    });
    let whole = element;
    for (let around = parent; around && around.tagName !== "MAIN"; around = around.parentElement) {
      const copy = around.cloneNode(false) as HTMLElement;
      copy.style.display = "contents";
      copy.append(whole);
      whole = copy;
    }
    layer.append(whole);
  }
  document.body.append(layer);
  return layer;
}

// A row that was opened

/** Its text may come a little later, and make it longer. */
let opened: { row: HTMLElement; until: number } | null = null;
const leave = () => {
  opened = null;
};

/** As much of it as the screen can show, and always its title. */
export function showWhole(row: HTMLElement | null) {
  if (!row?.isConnected) return;
  if (opened?.row !== row) {
    opened = { row, until: performance.now() + 1500 };
    // The user goes elsewhere: the page does not take them back.
    for (const type of ["pointerdown", "wheel", "keydown"]) {
      addEventListener(type, leave, { once: true, passive: true });
    }
  }
  const by = Math.min(boxOf(row).bottom + 14 - innerHeight, topOf(row) - barHeight() - 8);
  if (by > 4) scrollBy({ top: by, behavior: isStill() ? "auto" : "smooth" });
}

/** A mark goes from the last thing chosen to this one: the pill of the navigation, for example. */
export function slide(mark: Element | null | undefined, from: DOMRect | undefined) {
  if (!mark || !from?.width || isStill()) return;
  const to = boxOf(mark);
  if (!to.width || (to.left === from.left && to.width === from.width)) return;
  const by = from.left + from.width / 2 - (to.left + to.width / 2);
  const start = `translateX(${by}px) scaleX(${from.width / to.width})`;
  mark.animate({ transform: [start, "none"] }, { duration: 380, easing: SPRING });
}
