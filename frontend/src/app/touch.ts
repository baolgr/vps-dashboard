/** What a finger expects of an app: a window that is pulled down closes, what is behind it never
 * moves, a press beside a field only puts the keyboard away, and nothing changes under a finger; or
 * what has changed does not take its second press. */

import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { glide } from "./glide";
import { fieldInUse, hasKeyboard, hideKeyboard } from "./keyboard";
import { isMoving } from "./still";

/** What does something when it is pressed. */
const ACTS = "a, button, input, label, select, summary, textarea, [role=option]";
/** A press beside a field that is not for the keyboard: between two keys of the terminal, or around
 * the search, which is nothing without its field and closes with it. */
const KEEPS = ".tkeyb, dialog.palette";
/** A press is short, in milliseconds, and stays in place, in points: a finger trembles. */
const PRESS = { time: 450, room: 10 };

const isActive = (target: EventTarget | null) => target instanceof Element && !!target.closest(ACTS);

/** Milliseconds after a press or a movement of the page before it is over, and after which one that
 * has not ended was lost. */
const REST = { after: 180, lost: 4000 };
let usedAt = -Infinity;
let isHeld = false;
const waiting = new Set<() => void>();
let next = 0;

/** For what nobody has asked: it must not take the place of what a finger is about to press, stop a
 * page that slides, nor cut a movement. The same change does not wait twice. */
export function atRest(change: () => void) {
  waiting.add(change);
  clearTimeout(next);
  changeAtRest();
}
function changeAtRest() {
  const isUsed = performance.now() - usedAt <= (isHeld ? REST.lost : REST.after);
  if (isUsed || isMoving()) {
    next = window.setTimeout(changeAtRest, REST.after);
    return;
  }
  const changes = [...waiting];
  waiting.clear();
  for (const change of changes) change();
}
/** What has just come takes its place on the page. */
export const arrive = (change: () => void) => {
  atRest(() => {
    glide(change);
  });
};

function watchUse() {
  const watch = (types: string[], isDown: (event: Event) => boolean) => {
    const mark = (event: Event) => {
      usedAt = performance.now();
      isHeld = isDown(event);
    };
    for (const type of types) document.addEventListener(type, mark, { passive: true });
  };
  // Safari ends the pointer of a finger that scrolls: only the touches say that it is still there.
  watch(["pointerdown", "pointerup", "pointercancel"], (event) =>
    (event as PointerEvent).pointerType === "touch" ? isHeld : event.type === "pointerdown",
  );
  watch(["touchstart", "touchend", "touchcancel"], (event) => (event as TouchEvent).touches.length > 0);
  // Of the page: that of a text inside it does not come here.
  watch(["touchmove", "scroll"], () => isHeld);
}

/** The second press of a double one is for what was there before it: milliseconds, and points. The
 * page takes as long to change. */
export const TWICE = { time: 350, room: 24 };
let last = { x: 0, y: 0, at: -Infinity, on: null as WeakRef<Element> | null };

const isSecond = (x: number, y: number, at: number) =>
  at - last.at < TWICE.time && Math.hypot(x - last.x, y - last.y) < TWICE.room;

/** Two keys side by side, pressed quickly: the first one is still at its place, so that nothing has
 * come under the finger. */
function isBeside(on: Element): boolean {
  const first = last.on?.deref();
  if (!first || first.parentElement !== on.parentElement) return false;
  const { left, right, top, bottom } = first.getBoundingClientRect();
  return last.x >= left && last.x <= right && last.y >= top && last.y <= bottom;
}

/** The first one has opened a window, closed one, or gone to another page: what has just come under
 * the finger does not take the second. Several presses on the same thing count. */
function dropSecondPress() {
  let isDropped = false;
  const look = (event: MouseEvent) => {
    const { target, detail, clientX: x, clientY: y, timeStamp: at } = event;
    const isClick = event.type === "click";
    if (!(target instanceof Element) || (isClick && !detail)) return; // or a key
    const on = target.closest(`${ACTS}, .tbox`) ?? target;
    // The end of a slow press goes with its start.
    const isOther = isSecond(x, y, at) && on !== last.on?.deref() && !isBeside(on);
    isDropped = (isClick && isDropped) || isOther;
    if (isDropped) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    if (isClick) last = { x, y, at, on: isDropped ? last.on : new WeakRef(on) };
  };
  addEventListener("pointerdown", look, true);
  addEventListener("click", look, true);
}

export function listenToFingers() {
  watchUse();
  dropSecondPress();
  let start: { x: number; y: number; at: number; isStop: boolean } | null = null;
  const farOf = ({ clientX, clientY }: Touch) =>
    start ? Math.hypot(clientX - start.x, clientY - start.y) : 0;
  /** The last movement of a page that a finger pulls or has thrown. A terminal that writes also
   * scrolls, by itself: a press on it stops nothing. */
  let slidAt = 0;
  let isPulled = false;
  const slides = () => Date.now() - slidAt < 80;
  document.addEventListener(
    "scroll",
    () => {
      if (isPulled || slides()) slidAt = Date.now();
    },
    { capture: true, passive: true },
  );
  // Safari only shows that something is pressed on a page that listens to the fingers:
  // https://bugs.webkit.org/show_bug.cgi?id=310540
  document.addEventListener(
    "touchstart",
    ({ touches }) => {
      const [finger] = touches;
      start =
        finger && touches.length === 1
          ? { x: finger.clientX, y: finger.clientY, at: Date.now(), isStop: slides() }
          : null;
      slidAt = 0;
    },
    { passive: true },
  );
  document.addEventListener(
    "touchmove",
    ({ touches: [finger] }) => {
      isPulled = !!finger && farOf(finger) > PRESS.room;
    },
    { passive: true },
  );
  document.addEventListener("touchend", (event) => {
    isPulled = false;
    const [finger] = event.changedTouches;
    // A finger that stops a movement does only that.
    if (!start || start.isStop || !finger || !hasKeyboard()) return;
    if (farOf(finger) > PRESS.room || Date.now() - start.at > PRESS.time) return;
    if (isSecond(finger.clientX, finger.clientY, event.timeStamp)) return; // the first has opened it
    const target = event.target as Element;
    if (spent || isActive(target) || target.closest(KEEPS) || !getSelection()?.isCollapsed) return;
    event.preventDefault(); // nothing else: what is under the finger is not pressed
    hideKeyboard();
  });
}

/** The click that this press would make is for nobody: it has already closed something. */
function dropClick() {
  const drop = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    stop();
  };
  const stop = () => {
    removeEventListener("click", drop, true);
    if (spent === drop) spent = null;
  };
  spent = drop;
  addEventListener("click", drop, true);
  addEventListener("pointerdown", stop, { capture: true, once: true }); // another press
  setTimeout(stop, PRESS.time + 250);
}
let spent: ((event: Event) => void) | null = null;

/** A press outside of `box`, or Escape, closes it. On a phone, a press on nothing in particular does
 * only that. `opener`: what opens it and closes it. */
export function useAway(box: RefObject<HTMLElement | null>, onAway: () => void, opener?: string) {
  const last = useRef(onAway);
  last.current = onAway;
  useEffect(() => {
    const leave = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!box.current || box.current.contains(target)) return;
      if (opener && target.closest(opener)) return;
      if (isSecond(event.clientX, event.clientY, event.timeStamp)) return;
      last.current();
      if (event.pointerType !== "mouse" && !isActive(target)) dropClick();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !box.current) return;
      event.preventDefault();
      event.stopPropagation();
      last.current();
    };
    addEventListener("pointerdown", leave, true);
    addEventListener("keydown", escape, true);
    return () => {
      removeEventListener("pointerdown", leave, true);
      removeEventListener("keydown", escape, true);
    };
  }, [box, opener]);
}

// What moves under a finger

/** From what is under the finger to `end`, what can be longer than its box. */
function scrollers(target: Element, end: Element, way: "x" | "y"): Element[] {
  const found: Element[] = [];
  for (let element: Element | null = target; element; element = element.parentElement) {
    const { scrollWidth, clientWidth, scrollHeight, clientHeight } = element;
    const isLonger = way === "x" ? scrollWidth > clientWidth + 1 : scrollHeight > clientHeight + 1;
    if (isLonger) {
      const { overflowX, overflowY } = getComputedStyle(element);
      if (/auto|scroll/.test(way === "x" ? overflowX : overflowY)) found.push(element);
    }
    if (element === end) break;
  }
  return found;
}

/** Whether the style lets Safari scroll something up or down from there, in a box or behind it.
 * https://w3c.github.io/pointerevents/#determining-supported-direct-manipulation-behavior */
function mayScroll(target: Element): boolean {
  for (let element: Element | null = target; element; element = element.parentElement) {
    const { touchAction, overflowX, overflowY } = getComputedStyle(element);
    if (touchAction && !/auto|manipulation|pan-y/.test(touchAction)) return false;
    if (/auto|scroll/.test(overflowX + overflowY)) return true;
  }
  return true;
}

/** A finger that has waited on a field moves its cursor, and one that moves while something is
 * selected may hold one of its ends. */
function isSelecting(target: Element, waited: number): boolean {
  const field = fieldInUse();
  if (field && field.selectionStart !== field.selectionEnd) return true;
  if (getSelection()?.isCollapsed === false) return true;
  return waited > PRESS.time && !!target.closest("input, textarea");
}

interface Pull {
  /** What is written in it would be lost: it resists, and stays. */
  holds: () => boolean;
  onClose: () => void;
}

/** "free": left to the browser. "still": it would move what is behind, so nothing moves. */
type Way = "free" | "still" | "pull" | null;

/** Points before the way of a finger is decided, where Safari would move what is behind: it does after
 * 10. Not at the first one: a press whose movement was refused does nothing any more.
 * https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/ios/WKTouchEventsGestureRecognizer.mm */
const SOON = 6;

/** Of the finger, that the window has once it is let go: milliseconds. */
const THROW = 180;
/** The window closes beyond this share of its height. */
const FAR = 0.4;

/** A window that comes from the bottom goes back there with the finger. Without `pull`, the page is
 * only kept still under `box`: Safari moves it behind a window and under the keyboard, even when it
 * must not scroll. https://bugs.webkit.org/show_bug.cgi?id=299084
 *
 * Where nothing scrolls, the style says so (`touch-action`), and nothing has to be refused. */
export function useFinger(box: RefObject<HTMLElement | null>, pull?: Pull) {
  const last = useRef(pull);
  last.current = pull;
  useEffect(() => {
    const own = box.current;
    if (!own) return;
    let from: { x: number; y: number; at: number } | null = null;
    let way: Way = null;
    /** `room`: what the finger had done when the window has begun to follow it. */
    let pulled = { base: 0, height: 0, shift: 0, room: 0 };
    let trail: { y: number; at: number }[] = [];

    /** Decided once: when Safari scrolls, nothing stops it. */
    const wayOf = (target: Element, x: number, y: number, waited: number): Way => {
      const far = Math.hypot(x, y);
      if (far < SOON) return null;
      const found = scrollers(target, own, "y");
      const isLoose = !found.length && mayScroll(target);
      if (far < PRESS.room && !isLoose) return null;
      if (isSelecting(target, waited)) return "free";
      const isAcross = Math.abs(x) > Math.abs(y);
      if (isAcross && scrollers(target, own, "x").length) return "free";
      if (y < 0 ? found.length : found.some(({ scrollTop }) => scrollTop > 0)) return "free";
      const rests = isLoose ? "still" : "free";
      if (isAcross || y < 0 || !last.current || !comesFromBelow(own)) return rests;
      if (!hasKeyboard()) return "pull";
      hideKeyboard();
      return "still";
    };
    /** It leaves by itself, or another one has come: the finger does not hold it any more. */
    const isLost = () => own.classList.contains(way === "pull" ? "held" : "out") !== (way === "pull");

    const start = ({ touches, target, timeStamp: at }: TouchEvent) => {
      const [finger] = touches;
      if (own.classList.contains("held")) settle(own); // the last touch has ended without a word
      [from, way, trail] = [null, null, []];
      if (!finger || touches.length > 1 || isLost()) return;
      const { clientX: x, clientY: y } = finger;
      // Beside the window, its style is enough: see `::backdrop`.
      if (target !== own || y >= own.getBoundingClientRect().top) from = { x, y, at };
    };
    const move = (event: TouchEvent) => {
      const [finger] = event.touches;
      if (isLost()) from = null;
      if (!from || !finger || event.touches.length > 1) return; // two fingers zoom
      if ((window.visualViewport?.scale ?? 1) > 1.01) return; // and one goes around then
      const [x, y] = [finger.clientX - from.x, finger.clientY - from.y];
      if (!way) {
        way = wayOf(event.target as Element, x, y, event.timeStamp - from.at);
        if (way === "pull") {
          // It may still be rising.
          const base = new DOMMatrixReadOnly(getComputedStyle(own).transform).m42;
          pulled = { base, height: own.offsetHeight, shift: base, room: Math.min(y, PRESS.room) };
          own.classList.add("held");
        }
      }
      if (!way || way === "free") return;
      if (event.cancelable) event.preventDefault();
      if (way !== "pull") return;
      const by = y - pulled.room;
      pulled.shift = Math.max(0, pulled.base + (last.current?.holds() ? by / 5 : by));
      own.style.transform = `translateY(${pulled.shift}px)`;
      own.style.setProperty("--pulled", (pulled.shift / pulled.height).toFixed(3));
      trail = [...trail.slice(-7), { y: finger.clientY, at: event.timeStamp }];
    };
    const end = ({ timeStamp, type }: TouchEvent) => {
      const isPulled = way === "pull" && !isLost();
      [from, way] = [null, null];
      if (!isPulled) return;
      const recent = trail.filter(({ at }) => timeStamp - at < 100);
      const [first, now] = [recent[0], recent.at(-1)];
      const time = first && now ? now.at - first.at : 0;
      const speed = first && now && time ? (now.y - first.y) / time : 0;
      const { shift, height } = pulled;
      const isNear = shift + speed * THROW < height * FAR;
      // Or the system has taken the finger, for one of its own gestures.
      if (isNear || last.current?.holds() || type === "touchcancel") {
        settle(own);
        return;
      }
      const fall = Math.max(140, Math.min(280, (height - shift) / Math.max(speed, 1)));
      own.style.setProperty("--fall", `${Math.round(fall)}ms`);
      last.current?.onClose();
    };
    own.addEventListener("touchstart", start, { passive: true });
    own.addEventListener("touchmove", move, { passive: false });
    own.addEventListener("touchend", end);
    own.addEventListener("touchcancel", end);
    return () => {
      own.removeEventListener("touchstart", start);
      own.removeEventListener("touchmove", move);
      own.removeEventListener("touchend", end);
      own.removeEventListener("touchcancel", end);
    };
  }, [box]);
}

/** The style says where a window comes from: see `--from`. */
const comesFromBelow = (box: Element) =>
  getComputedStyle(box).getPropertyValue("--from").includes("100%");

/** The finger has left the window: its style brings it back, or takes it away. */
export function settle(box: HTMLElement) {
  box.classList.remove("held");
  box.style.removeProperty("transform");
  box.style.removeProperty("--pulled");
}
