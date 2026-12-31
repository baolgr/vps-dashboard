/** The two cities, while one page takes the place of another. */

import { beforeEach, expect, it, vi } from "vitest";
import type { PageName } from "../model/pages";
import { pretend } from "../test/finger";
import { show } from "./motion";

interface Played {
  element: Element;
  frames: Record<string, (string | number)[]>;
  how: { duration: number; delay?: number };
  onfinish?: () => void;
}
let played: Played[];

const cityOf = (page: PageName) => `
  <main><div class="top"><div class="sc" data-focus="${page === "home" ? "" : page}">
    <div class="in" id="${page}"></div>
  </div></div></main>`;

beforeEach(() => {
  pretend({ moves: true });
  played = [];
  vi.spyOn(Element.prototype, "animate").mockImplementation(function (this: Element, frames, how) {
    const one = { element: this, frames, how } as unknown as Played;
    played.push(one);
    return one as unknown as Animation;
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 40, 393, 300),
  );
});

/** Goes there, and gives what is seen: the cities from the one behind to the one in front. */
function go(from: PageName, to: PageName) {
  document.body.innerHTML = `<div id="app">${cityOf(from)}</div>`;
  const app = document.getElementById("app");
  const change = () => {
    if (app) app.innerHTML = cityOf(to);
  };
  show(change, from, to);
  return [...document.querySelectorAll(".in")].map(({ id }) => id);
}
const fadeOf = (id: string) =>
  played.find(({ element, frames }) => element.id === id && "opacity" in frames);

it.each<[PageName, PageName]>([
  ["cluster", "mistral"],
  ["mistral", "home"],
])("covers the city of %s with the one of %s before it leaves", (from, to) => {
  expect(go(from, to)).toEqual([from, to]);
  const [come, leave] = [fadeOf(to), fadeOf(from)];
  expect([come?.frames["opacity"], leave?.frames["opacity"]]).toEqual([
    [0, 1],
    [1, 0],
  ]);
  expect(leave?.how.delay).toBeGreaterThanOrEqual(come?.how.duration ?? Infinity);
  leave?.onfinish?.();
  expect(document.getElementById(from)).toBeNull();
});

it.each<PageName>(["home", "terminal"])("only puts lights out from %s, where all are on", (from) => {
  expect(go(from, "mistral")).toEqual(["mistral", from]);
  expect(fadeOf("mistral")).toBeUndefined();
  expect(fadeOf(from)?.how.delay).toBeUndefined();
});
