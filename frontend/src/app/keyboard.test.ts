/** The keyboard of a phone, which only covers the end of the page. */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeRoom, pretend } from "../test/finger";

const root = document.documentElement;
const told = () => ["--seen", "--above", "--keys"].map((name) => root.style.getPropertyValue(name));
const frame = () => new Promise((resolve) => setTimeout(resolve, 40));
let page: AbortController;
let room: ReturnType<typeof fakeRoom>["room"];
let change: ReturnType<typeof fakeRoom>["change"];
let field: HTMLInputElement;

beforeEach(async () => {
  vi.resetModules();
  localStorage.clear();
  root.removeAttribute("style");
  pretend();
  document.body.innerHTML = `<input><input inputmode="numeric"><input type="checkbox">`;
  field = document.querySelector("input") as HTMLInputElement;
  page = new AbortController();
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, "addEventListener").mockImplementation((type: string, listener: unknown) => {
    add(type, listener as EventListener, { signal: page.signal });
  });
  ({ room, change } = fakeRoom());
  const { followKeyboard } = await import("./keyboard");
  followKeyboard();
});
afterEach(() => {
  page.abort();
  vi.restoreAllMocks();
});

it("tells what the keyboard covers, then nothing any more", async () => {
  field.focus();
  await frame();
  expect(told()).toEqual(["", "", ""]); // its height is not known yet
  change(innerHeight - 336, 20);
  await frame();
  expect(told()).toEqual([`${innerHeight - 336}px`, "20px", "316px"]);
  expect(root.matches("[data-keys]")).toBe(true);
  field.blur();
  expect(told()).toEqual(["", "", ""]);
  expect(root.matches("[data-keys]")).toBe(false);
});

it("leaves with the keyboard the second time, and forgets one that does not come", async () => {
  field.focus();
  change(innerHeight - 336);
  await frame();
  field.blur();
  change(innerHeight);
  await frame();
  field.focus();
  await frame();
  expect(told()[2]).toBe("336px"); // before Safari says so
  await new Promise((resolve) => setTimeout(resolve, 750));
  expect(told()).toEqual(["", "", ""]); // a real keyboard: none comes on the screen
  field.blur();
  field.focus();
  await frame();
  expect(told()).toEqual(["", "", ""]);
});

it("does not take the height of another kind of keyboard", async () => {
  field.focus();
  change(innerHeight - 336);
  await frame();
  field.blur();
  change(innerHeight);
  await frame();
  document.querySelectorAll("input")[1]?.focus();
  await frame();
  expect(told()).toEqual(["", "", ""]);
});

it("does not take for a keyboard what iOS 26 forgets, a zoom, or a box to tick", async () => {
  field.focus();
  change(innerHeight - 24);
  await frame();
  expect(told()).toEqual(["", "", ""]);
  document.querySelectorAll("input")[2]?.focus();
  change(innerHeight - 336);
  await frame();
  expect(told()).toEqual(["", "", ""]);
  // Two fingers: less of the page is seen, and the field has no keyboard.
  field.focus();
  room.scale = 2;
  change(innerHeight / 2);
  await frame();
  expect(told()).toEqual(["", "", ""]);
  expect(document.documentElement.hasAttribute("data-zoomed")).toBe(true);
  room.scale = 1;
  change(innerHeight);
  await frame();
  expect(document.documentElement.hasAttribute("data-zoomed")).toBe(false);
});

it("lets the terminal carry what goes up with the keyboard, and only while it is there", async () => {
  const { goWithKeyboard, expectKeyboard } = await import("./keyboard");
  const carried: (() => void)[] = [];
  const stop = goWithKeyboard((next) => {
    carried.push(next);
  });
  field.focus();
  change(innerHeight - 336);
  await frame();
  expect(told()).toEqual(["", "", ""]); // it has not been carried yet
  carried.pop()?.();
  expect(told()[2]).toBe("336px");
  field.blur();
  expect(told()[2]).toBe("336px");
  carried.pop()?.();
  expect(told()[2]).toBe("");
  stop();
  change(innerHeight);
  await frame();
  field.focus();
  expectKeyboard(); // in the press: the page does not wait for the next picture
  expect(told()[2]).toBe("336px");
  expect(carried).toEqual([]);
});
