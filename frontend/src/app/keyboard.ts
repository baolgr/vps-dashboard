/** The keyboard of a phone covers the end of the page, and nothing is laid out again: Safari only
 * makes smaller the part that is seen. While it is open, the page has `data-keys`, and three lengths:
 * `--seen`, the height of that part; `--above`, what is over it; `--keys`, what the keyboard covers.
 *
 * https://developer.chrome.com/blog/viewport-resize-behavior */

import { recall, remember } from "./device";
import { isStill } from "./still";

const root = document.documentElement;
/** Less is no keyboard: iOS 26.0 forgets 24 px behind the one that it closes.
 * https://bugs.webkit.org/show_bug.cgi?id=297779 */
const LEAST = 40;
/** Less is only the bar that comes with a real keyboard. */
const WHOLE = 160;
/** Milliseconds: a keyboard that is expected and not there by then does not come. */
const COMES = 700;
/** And after which Safari has moved the page for the field. */
const BRINGS = 350;
/** Its last height, so that the page leaves with it, and not once it is there. */
const PLACE = "keyboard";

const NO_KEYS = ["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"];

export const isTouch = () => matchMedia("(pointer: coarse)").matches;

/** The field that has the keyboard. */
export function fieldInUse(): HTMLInputElement | HTMLTextAreaElement | null {
  const field = document.activeElement;
  if (field instanceof HTMLTextAreaElement) return field;
  return field instanceof HTMLInputElement && !NO_KEYS.includes(field.type) ? field : null;
}
export const hasKeyboard = () => isTouch() && fieldInUse() !== null;
export const hideKeyboard = () => fieldInUse()?.blur();

/** The digits, the letters and the passwords do not have the same height, nor the two ways to hold
 * the phone. */
const kindOf = ({ inputMode, type }: HTMLElement & { type: string }) =>
  `${innerWidth} ${inputMode || type}`;

const heights = () => (recall(PLACE) ?? {}) as Record<string, number | undefined>;
function keep(kind: string, height: number | undefined) {
  const known = heights();
  if (known[kind] !== height) remember(PLACE, { ...known, [kind]: height });
}

/** What goes up and down with the keyboard, and has its own movement for it. */
let carry = (change: () => void) => {
  change();
};
/** Gives the way back. */
export function goWithKeyboard(next: typeof carry): () => void {
  const last = carry;
  carry = next;
  return () => {
    carry = last;
  };
}

/** `false`: it was already so. */
function tell(seen: number, above: number): boolean {
  const lengths = {
    "--seen": seen,
    "--above": above,
    "--keys": Math.max(0, innerHeight - seen - above),
  };
  const fresh = Object.entries(lengths)
    .map(([name, length]) => [name, `${Math.round(length)}px`] as const)
    .filter(([name, said]) => root.style.getPropertyValue(name) !== said);
  if (!fresh.length) return false;
  carry(() => {
    root.dataset["keys"] = "";
    for (const [name, said] of fresh) root.style.setProperty(name, said);
  });
  return true;
}
let late = 0;
/** The window around the field has another height: it stays in it. On a page, Safari brings it above
 * the keyboard itself, but does not know what is over the page: the style does, see `scroll-margin`.
 * The terminal keeps its own field in place. */
function keepSeen(field: Element) {
  clearTimeout(late);
  if (field.closest("dialog")) field.scrollIntoView({ block: "nearest" });
  else if (field.closest(".pg")) {
    late = window.setTimeout(() => {
      if (field !== document.activeElement) return;
      field.scrollIntoView({ block: "nearest", behavior: isStill() ? "auto" : "smooth" });
    }, BRINGS);
  }
}
const isTold = () => root.style.getPropertyValue("--seen") !== "";
function forget() {
  if (!isTold()) return;
  carry(() => {
    delete root.dataset["keys"];
    for (const name of ["--seen", "--above", "--keys"]) root.style.removeProperty(name);
  });
}
/** A field has just got the focus, in a press that is over: its keyboard comes. */
export let expectKeyboard = () => undefined as unknown;

export function followKeyboard() {
  const room = window.visualViewport;
  if (!room) return;
  let next = 0;
  let coming = 0;
  const settle = () => {
    clearTimeout(coming);
    coming = 0;
  };
  const read = () => {
    next = 0;
    root.toggleAttribute("data-zoomed", room.scale > 1.01);
    const field = isTouch() ? fieldInUse() : null;
    const covered = innerHeight - room.height;
    if (!field || room.scale > 1.01 || (covered < LEAST && !coming)) {
      settle();
      forget();
      return;
    }
    if (covered < LEAST) return; // it is on its way
    settle();
    if (covered > WHOLE) keep(kindOf(field), Math.round(covered));
    if (tell(room.height, room.offsetTop)) keepSeen(field);
  };
  const readSoon = () => {
    next ||= requestAnimationFrame(read);
  };
  /** Once the press is over: what moves during it would get its end. */
  const expect = () => {
    const field = isTouch() ? fieldInUse() : null;
    if (!field || room.scale > 1.01) return;
    if (isTold()) {
      keepSeen(field); // from another field
      return;
    }
    const kind = kindOf(field);
    const height = heights()[kind];
    if (!height || height > innerHeight - WHOLE) return;
    if (tell(innerHeight - height, 0)) keepSeen(field);
    coming = window.setTimeout(() => {
      coming = 0;
      if (innerHeight - room.height < WHOLE) keep(kind, undefined);
      read();
    }, COMES);
  };
  expectKeyboard = expect;
  room.addEventListener("resize", readSoon);
  room.addEventListener("scroll", readSoon);
  document.addEventListener("focusin", () => {
    requestAnimationFrame(expect);
  });
  // At once, or the page would be drawn once more with a keyboard that leaves. Another application
  // in front also takes the focus, and gives it back: the field is then still the one in use.
  document.addEventListener("focusout", ({ relatedTarget }) => {
    if (!relatedTarget && !fieldInUse()) read();
  });
}
