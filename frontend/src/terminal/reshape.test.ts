/** The window of the terminals that takes another size: its parts, on a page where each has a place. */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pretend } from "../test/finger";
import type { View } from "./view";

type Box = [left: number, top: number, width: number, height: number];
interface Played {
  element: Element;
  frames: Record<string, string[]>;
  isOver: boolean;
  onfinish?: () => void;
}
let played: Played[];
let progress: number;
let places: Map<Element, Box>;
let section: HTMLElement;
const part = (selector: string) => section.querySelector(selector) as HTMLElement;

/** 400 × 600, with a navigation of 60 at its top. */
const SMALL: Record<string, Box> = {
  ".tt": [0, 60, 400, 40],
  ".tmore": [300, 60, 100, 40],
  ".tpane": [0, 100, 400, 350],
  ".tkeyb": [0, 450, 400, 50],
};
const TYPING: Record<string, Box> = {
  ".tt": [0, -40, 400, 40],
  ".tmore": [300, -40, 100, 40],
  ".tpane": [0, 0, 400, 150],
  ".tkeyb": [0, 150, 400, 150],
};
const put = (window: Box, parts: Record<string, Box>) => () => {
  places.set(section, window);
  for (const [selector, box] of Object.entries(parts)) places.set(part(selector), box);
};
const small = put([0, 60, 400, 440], SMALL);
const typing = put([0, 0, 400, 600], TYPING);

beforeEach(() => {
  vi.resetModules();
  pretend({ moves: true });
  played = [];
  progress = 0;
  places = new Map();
  document.documentElement.removeAttribute("style");
  document.body.innerHTML = `<section class="twin"><div class="tt"><div class="tmore"></div></div>
    <div class="tps"><div class="tpane"></div></div><div class="tkeyb"></div></section>`;
  section = document.querySelector("section") as HTMLElement;
  small();
  vi.stubGlobal("innerHeight", 600);
  Object.defineProperty(document.documentElement, "clientWidth", { value: 400, configurable: true });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const [left, top, width, height] = places.get(this) ?? [0, 0, 0, 0];
    return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect;
  });
  vi.spyOn(Element.prototype, "animate").mockImplementation(function (this: Element, frames) {
    const one = { element: this, frames, isOver: false } as unknown as Played;
    played.push(one);
    const effect = { getComputedTiming: () => ({ progress }) };
    const cancel = () => {
      one.isOver = true;
    };
    return Object.assign(one, { cancel, effect }) as unknown as Animation;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const reshape = async (change: () => void) => {
  (await import("./reshape")).reshape(section, change);
};
const starts = () =>
  Object.fromEntries(
    played
      .filter(({ isOver, frames }) => !isOver && frames["transform"])
      .map(({ element, frames }) => [element.className, frames["transform"]?.[0]]),
  );
const edges = () => played.findLast(({ frames }) => frames["clipPath"])?.frames["clipPath"];

it("brings the parts from where they were, for the keyboard", async () => {
  await reshape(typing);
  expect(edges()).toEqual([
    expect.stringContaining("inset(60px 0px 100px 0px"),
    expect.stringContaining("inset(0px 0px 0px 0px"),
  ]);
  expect(starts()).toEqual({
    tt: "translate(0px, 100px)", // the tabs leave by the top
    tpane: "translate(0px, 100px)",
    tkeyb: "translate(0px, 300px)", // its first line where the other one was
  });
  played.at(0)?.onfinish?.();
  expect(section.className).toBe("twin");
  expect(played.every(({ isOver }) => isOver)).toBe(true);
});

it("keeps the lines that leave until the end, and says that something moves", async () => {
  const { viewOf } = await import("./view");
  const { isMoving } = await import("../app/still");
  const said: string[] = [];
  const view = {
    first: 10,
    grid: { height: 20 },
    settle: () => said.push("settle"),
    showOlder: (gone: number) => said.push(`${gone} lines`),
    arrived: () => said.push("arrived"),
  };
  viewOf.set(part(".tpane"), view as unknown as View);
  expect(isMoving()).toBe(false);
  await reshape(() => {
    typing();
    view.first = 18;
  });
  expect([isMoving(), said]).toEqual([true, ["settle", "8 lines"]]);
  expect(starts()["tpane"]).toBe("translate(0px, 260px)"); // 100, and eight lines of 20
  played.at(0)?.onfinish?.();
  expect(said).toEqual(["settle", "8 lines", "arrived"]);
});

it("shows less and less of a window that becomes smaller, and keeps the keys on the keyboard", async () => {
  typing();
  await reshape(small);
  expect(section.className).toBe("twin moving held"); // it has the whole screen until the end
  expect(section.style.padding).toBe("60px 0px 100px");
  expect(starts()["tkeyb"]).toBe("translate(0px, -200px)"); // its last line where the other one was
  played.at(0)?.onfinish?.();
  expect([section.className, section.style.padding]).toEqual(["twin", ""]);
});

it("takes to the last line's button what is left once its terminal has moved", async () => {
  part(".tpane").classList.add("far");
  part(".tpane").innerHTML = `<button class="tend"></button>`;
  places.set(part(".tend"), [340, 390, 40, 40]);
  await reshape(() => {
    typing();
    places.set(part(".tend"), [340, 90, 40, 40]);
  });
  // The terminal comes from 100 lower, and the button from 300 lower, as the keys.
  expect(starts()).toMatchObject({ "tpane far": "translate(0px, 100px)", tend: "translate(0px, 200px)" });
});

it("takes the buttons along with the tabs, each to its side", async () => {
  await reshape(() => {
    put([20, 0, 360, 600], { ...TYPING, ".tt": [20, 0, 360, 40], ".tmore": [260, 0, 100, 40] })();
  });
  // The tabs come from 20 on the left, and the buttons from 40 on the right.
  expect(starts()).toMatchObject({ tt: "translate(-20px, 60px)", tmore: "translate(60px, 0px)" });
});

it("goes on from where it is seen when it changes again", async () => {
  await reshape(typing);
  progress = 0.5;
  await reshape(small);
  expect(edges()?.[0]).toContain("inset(30px 0px 50px 0px");
});

it("follows at once Safari, which moves the page for the field", async () => {
  typing();
  await reshape(() => {
    document.documentElement.style.setProperty("--above", "80px");
    for (const [element, [left, top, width, height]] of places) {
      if (element !== section) places.set(element, [left, top + 80, width, height]);
    }
  });
  expect(starts()).toEqual({});
  expect(section.className).toBe("twin");
});

it("moves nothing when the user has asked for calm", async () => {
  pretend({ moves: false });
  await reshape(typing);
  expect(played).toEqual([]);
});
