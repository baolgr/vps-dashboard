/** The window of the terminals goes from one size to another: the whole screen, or what the keyboard
 * leaves of it. It is laid out once, then each part goes from where it was seen: the edges, the tabs,
 * the text, the keys.
 *
 * The text goes on. The lines that leave its box, and those that come into it once the server has
 * given the terminal its new size, are drawn above it until the end of the movement. */

import { drawNow } from "../app/draw";
import { GLIDE } from "../app/glide";
import { isStill, moves, SPRING } from "../app/still";
import { viewOf, type View } from "./view";

const MOVE = { duration: GLIDE, easing: SPRING };

interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
  round: string;
}
interface Part {
  /** From the top of what is seen: the keyboard may have moved it. */
  top: number;
  left: number;
  height: number;
  view: View | null;
  /** The line at the top of its box. */
  line: number;
}
/** The one that has begun, and how to end it. */
let now: { window: HTMLElement; from: Edges; to: Edges; clock: Animation; end: () => void } | null = null;

const PARTS = ".tt, .tmore, .tps > *, .far > .tend, .tkeyb, .tcover";
const viewIn = (part: Element) => viewOf.get(part.querySelector(".tbox") ?? part) ?? null;

function edgesOf(window: HTMLElement): Edges {
  if (now?.window === window) {
    const { from, to, clock } = now;
    const done = clock.effect?.getComputedTiming().progress ?? 1;
    const mix = (side: "top" | "right" | "bottom" | "left") => from[side] + (to[side] - from[side]) * done;
    return { top: mix("top"), right: mix("right"), bottom: mix("bottom"), left: mix("left"), round: to.round };
  }
  const { top, right, bottom, left } = window.getBoundingClientRect();
  return { top, right, bottom, left, round: getComputedStyle(window).borderRadius };
}

function partsOf(window: HTMLElement): Map<HTMLElement, Part> {
  const above = parseFloat(document.documentElement.style.getPropertyValue("--above")) || 0;
  const parts = [...window.querySelectorAll<HTMLElement>(PARTS)].map((element) => {
    const { top, left, height } = element.getBoundingClientRect();
    const view = viewIn(element);
    return [element, { top: top - above, left, height, view, line: view?.first ?? 0 }] as const;
  });
  return new Map(parts);
}

/** `change` gives it its new size. */
export function reshape(window: HTMLElement | null, change: () => void) {
  if (!window || isStill()) {
    now?.end();
    change();
    return;
  }
  const from = edgesOf(window);
  const before = partsOf(window);
  now?.end();
  moves(GLIDE);
  drawNow(change);
  for (const { view } of before.values()) view?.settle();

  const to = edgesOf(window);
  const after = partsOf(window);
  const animations: Animation[] = [];
  const end = () => {
    now = null;
    for (const animation of animations) animation.cancel();
    for (const { view } of after.values()) view?.arrived();
    window.classList.remove("moving", "held");
    window.style.removeProperty("padding");
  };
  window.classList.add("moving");
  const isSmaller =
    from.top < to.top - 1 || from.left < to.left - 1 || from.right > to.right + 1 || from.bottom > to.bottom + 1;
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(window);
  const inside = [paddingTop, paddingRight, paddingBottom, paddingLeft].map(parseFloat);
  // It would be cut at its new edges: until the end it has the whole screen, and shows less and less.
  // Its size is not measured in between: the text would scroll back to fit in it.
  const { clientWidth } = document.documentElement;
  const whole = isSmaller ? { top: 0, right: clientWidth, bottom: innerHeight, left: 0 } : to;
  const around = ({ top, right, bottom, left }: Edges) =>
    [top - whole.top, whole.right - right, whole.bottom - bottom, left - whole.left] as const;
  const inset = (edges: Edges) =>
    `inset(${around(edges).map((by) => `${by}px`).join(" ")} round ${edges.round})`;
  if (isSmaller) {
    window.classList.add("held");
    window.style.padding = around(to).map((by, side) => `${by + (inside[side] ?? 0)}px`).join(" ");
  }
  const clock = window.animate({ clipPath: [inset(from), inset(to)] }, MOVE);
  animations.push(clock);
  clock.onfinish = end;
  now = { window, from, to, clock, end };

  const moved = new Map<Element | null | undefined, { x: number; y: number }>();
  for (const [element, part] of after) {
    const last = before.get(element);
    if (!last?.height || !part.height) continue;
    // What is written stays under its keys, and the keys over the keyboard.
    const isKeys = element.matches(".tkeyb");
    const byEnd = isKeys && part.height < last.height ? last.height - part.height : 0;
    const gone = part.line - last.line;
    let x = last.left - part.left;
    let y = last.top - part.top + byEnd + gone * (part.view?.grid.height ?? 0);
    // What it is in has gone before it, and takes it along.
    const around = moved.get(element.parentElement?.closest(PARTS));
    x -= around?.x ?? 0;
    y -= around?.y ?? 0;
    moved.set(element, { x, y });
    part.view?.showOlder(gone);
    if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    animations.push(element.animate({ transform: [`translate(${x}px, ${y}px)`, "none"] }, MOVE));
  }
  // Nothing has moved.
  if (animations.length === 1 && inset(from) === inset(to)) end();
}
