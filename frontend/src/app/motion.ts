/** From one page to another, the city moves like a camera, the pill of the navigation slides and
 * the text follows. Between two states of a page, see `glide.ts`.
 *
 * No picture of the page is taken: the page transitions of the browser keep theirs in memory. The
 * new city starts where the old one was, and the old one gives its memory back once it has left. The
 * line of the ground joins them, so that no building is ever seen twice. */

import { geometry, type Focus } from "../city/city";
import { PAGES, type PageName } from "../model/pages";
import { ghosts, GLIDE, glide, partOf, release, slide, vanish, type Part } from "./glide";
import { isStill, moves, SPRING } from "./still";

const TIME = 420;
/** Milliseconds in which a city comes, or leaves. */
const FADE = 160;
/** Every light of the city is on there. */
const LIT: PageName[] = ["home", "terminal"];
/** What is not the city. */
const TEXT = ["main > :not(.top, .tp)", "header", ".tp > :not(.sc)"];
/** What changes with the tabs of a page. */
const UNDER = ["header > :not(h1)", ".pg > :not(.tabs)", ".ft"];

const find = (selector: string) => document.querySelector<HTMLElement>(selector);
const all = (selectors: string[]) => [
  ...document.querySelectorAll<HTMLElement>(selectors.map((one) => `#app ${one}`).join()),
];

function cityPlace() {
  const city = find(".in:not(.was)");
  const stage = city?.parentElement;
  if (!city || !stage) return null;
  const box = city.getBoundingClientRect();
  const { scale, water, wall } = geometry((stage.dataset["focus"] || null) as Focus);
  const under = water * scale + wall;
  return {
    city,
    stage,
    scale,
    box,
    /** The line of the ground, on the screen and in the picture. */
    line: box.bottom - under,
    ground: box.height - under,
    sky: parseFloat(stage.style.getPropertyValue("--q")),
  };
}

/** The settings come after the last page. */
const index = (page: PageName) =>
  page === "settings" ? PAGES.length : PAGES.findIndex(({ id }) => id === page);

/** The words that were there leave, then those that are there now come. `side`: from where. 1: from
 * the right. */
function moveText(before: Part[], now: HTMLElement[], side: number) {
  moves(TIME);
  vanish(ghosts(before), 90, -side * 12);
  const late = { delay: 90, fill: "backwards" } as const;
  for (const element of now) {
    element.animate({ opacity: [0, 1] }, { duration: 220, easing: "ease-out", ...late });
    if (!side) continue;
    const arrive = { transform: [`translateX(${side * 20}px)`, "none"] };
    element.animate(arrive, { duration: 340, easing: SPRING, ...late });
  }
}

/** Another tab of the same page. */
export function turn(change: () => void, side: number) {
  const before = all(UNDER).map(partOf);
  change();
  if (!isStill()) moveText(before, all(UNDER), side);
}

/** Runs `change`, which must draw the new page at once, and joins the two pages. */
export function show(change: () => void, from: PageName, to: PageName) {
  const before = cityPlace();
  if (!before || isStill()) {
    if (from === to) glide(change);
    else change();
    return;
  }
  const pill = find(".pill")?.getBoundingClientRect();
  const isSame = from === to;
  const last = isSame ? [] : all(TEXT).map(partOf);
  const wasVisible = before.box.bottom > 60;
  if (wasVisible) before.city.remove();
  if (isSame) glide(change);
  else change();
  const after = cityPlace();
  slide(find(".pill"), pill);
  if (!isSame) {
    // Between two pages of the navigation, the text comes from the side of the new one.
    const isHome = from === "home" || to === "home";
    moveText(last, all(TEXT), isHome ? 0 : Math.sign(index(to) - index(from)));
  }
  if (!after) return;
  if (!wasVisible) {
    after.stage.animate({ opacity: [0, 1] }, { duration: 260, easing: "ease-out" });
    return;
  }

  const { stage } = after;
  const old = before.city;
  const fall = after.line - before.line;
  const zoom = after.scale / before.scale;
  const move = { duration: isSame ? GLIDE : TIME, easing: SPRING };
  stage.classList.add("move");
  old.classList.add("was");
  Object.assign(old.style, {
    top: `${before.box.top - stage.getBoundingClientRect().top}px`,
    bottom: "auto",
    width: `${before.box.width}px`,
    height: `${before.box.height}px`,
    transformOrigin: `50% ${before.ground}px`,
  });
  after.city.style.transformOrigin = `50% ${after.ground}px`;
  // What is in both must not pale, and a light comes as little by little as it goes. So the new city
  // comes over the old one, which leaves once it is covered. When the lights only go, the old city
  // leaves at once, over the new one.
  const isDarker = LIT.includes(from) && !isSame;
  if (isDarker) stage.append(old);
  else {
    after.city.before(old);
    after.city.animate({ opacity: [0, 1] }, { duration: FADE, easing: "ease-out" });
  }
  const leave = isDarker
    ? { duration: 1.5 * FADE, easing: "ease-in-out" }
    : { duration: FADE, delay: FADE, easing: "ease-in" };
  const sky = { transform: [`scaleY(${before.sky / after.sky})`, "none"] };
  stage.animate(sky, { ...move, pseudoElement: "::before" });
  const start = `translateY(${-fall}px) scale(${1 / zoom})`;
  after.city.animate({ transform: [start, "none"] }, move).onfinish = () => {
    stage.classList.remove("move");
  };
  old.animate({ transform: ["none", `translateY(${fall}px) scale(${zoom})`] }, move);
  old.animate({ opacity: [1, 0] }, leave).onfinish = () => {
    release(old);
  };
}
