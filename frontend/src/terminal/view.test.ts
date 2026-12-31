/** What a terminal shows while its box takes another size: the server gives it the same one later. */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { frame, lines, openView, type Shown } from "../test/screen";
import type { View } from "./view";

let shown: Shown;
let view: View;
const older = () => shown.older();
const prompt = () => shown.placeOf();
const roomFor = (rows: number) => {
  shown.roomFor(rows);
};
const print = (text: string) => shown.print(text);
/** The user moves nothing any more. */
const rest = () => new Promise((resolve) => setTimeout(resolve, 260));
const answer = () => shown.answer();

beforeEach(async () => {
  shown = await openView();
  ({ view } = shown);
  roomFor(30);
  view.resized();
  await answer();
});
afterEach(() => {
  shown.free();
});

it("keeps the last lines over the keyboard, before the server knows", async () => {
  await print(lines(50));
  expect(prompt()).toBe(29);
  roomFor(12);
  view.settle();
  expect(prompt()).toBe(11);
  await answer();
  expect(prompt()).toBe(11);
  expect(view.first).toBe(39); // 50 lines and the one of the cursor: the last twelve
});

it("does not move an almost empty screen", async () => {
  await print("$ echo hello\r\nhello\r\n$ ");
  roomFor(12);
  view.settle();
  expect([prompt(), view.first]).toEqual([2, 0]);
  await answer();
  expect([prompt(), view.first]).toEqual([2, 0]);
  roomFor(30);
  view.settle();
  expect(prompt()).toBe(2);
  await answer();
  expect(prompt()).toBe(2);
});

it("draws at once the older lines that come back, until the server has given them", async () => {
  await print(lines(50));
  roomFor(12);
  view.settle();
  await answer();
  roomFor(30);
  view.settle();
  expect([prompt(), view.first]).toEqual([29, 21]);
  view.showOlder(view.first - 39);
  expect(parseFloat(older()?.style.height ?? "")).toBe(18 * view.grid.height);
  view.arrived();
  expect(older()).not.toBeNull(); // the movement is over, and the server has not answered
  await answer();
  expect(older()).toBeNull();
  expect([prompt(), view.first]).toEqual([29, 21]);
});

it("scrolls at once in a box that has grown, before the server has given it its older lines", async () => {
  await print(lines(50));
  roomFor(12);
  view.settle();
  await answer();
  roomFor(30);
  view.settle();
  await frame();
  const { height } = view.grid;
  /** The lines that are drawn above the canvas, and where they end. */
  const above = () => {
    const { top, height: high } = older()?.style ?? {};
    return [parseFloat(top ?? ""), parseFloat(top ?? "") + parseFloat(high ?? "")];
  };
  expect([view.first, prompt(), ...above()]).toEqual([21, 29, 6, 6 + 18 * height]);
  await shown.scroll(-3.5 * height);
  expect([view.first, prompt()]).toEqual([17.5, 32.5]);
  expect(above()).toEqual([6 - height / 2, 6 + 17.5 * height]);
  await answer();
  expect([view.first, prompt(), older()]).toEqual([17.5, 32.5, null]);
});

it("shows the end of a terminal that has more rows than a phone on its side", async () => {
  await print(lines(50));
  roomFor(3);
  view.settle();
  expect(shown.sent.at(-1)).toMatchObject({ do: "size", rows: 6 });
  await answer();
  expect([prompt(), older()]).toEqual([2, null]);
  await print("more\r\n$ ");
  expect(prompt()).toBe(2);
  roomFor(30);
  view.settle();
  await answer();
  expect(prompt()).toBe(29);
});

it("does not wait for ever for a size that another device has", async () => {
  await print(lines(50));
  roomFor(12);
  view.settle();
  await answer();
  roomFor(30);
  view.settle();
  view.showOlder(view.first - 39);
  view.arrived();
  await new Promise((resolve) => setTimeout(resolve, 700));
  expect(older()).toBeNull();
  expect(prompt()).toBe(11);
});

it("keeps the lines that leave until they have left", async () => {
  await print(lines(50));
  const last = view.first;
  roomFor(12);
  view.settle();
  view.showOlder(view.first - last);
  expect(older()?.querySelectorAll("canvas")).toHaveLength(1);
  await answer();
  expect(older()).not.toBeNull();
  view.arrived();
  expect(older()).toBeNull();
});

it("does not take for the user the keys that change the height of the box", async () => {
  await print(lines(50));
  roomFor(12); // the field has two lines now
  view.scrolled(); // of the lines that have just come
  await frame();
  expect(prompt()).toBe(11);
  await print("more\r\n$ ");
  expect(prompt()).toBe(11);
  roomFor(14); // one line again: the browser scrolls back as far as it must
  shown.told();
  await frame();
  await print("and more\r\n$ ");
  expect(prompt()).toBe(13);
});

it("stays on what is read", async () => {
  await print(lines(50));
  await shown.scroll(-11 * view.grid.height);
  expect(view.first).toBe(10);
  roomFor(12);
  view.settle();
  expect(view.first).toBe(10);
  await answer();
  expect(view.first).toBe(10);
});

it("follows the last line again when the lines above it were erased", async () => {
  await print(lines(80));
  await shown.scroll(-20 * view.grid.height);
  await rest();
  await print(`\x1b[H\x1b[2J\x1b[3J${lines(20)}`);
  roomFor(12);
  view.settle();
  expect(prompt()).toBe(11);
});

it("expects no older line above a screen that has just been cleared", async () => {
  await print(lines(50));
  roomFor(12);
  view.settle();
  await answer();
  await print("\x1b[H\x1b[2J$ ");
  roomFor(30);
  view.settle();
  await frame();
  expect([prompt(), older()]).toEqual([0, null]);
  await answer();
  expect(prompt()).toBe(0);
});

it("shows the end of a program that has the whole screen, which has no older line", async () => {
  await print(lines(50));
  await print("\x1b[?1049h\x1b[Hfirst\x1b[30;1Hlast");
  expect(view.first).toBe(0);
  roomFor(12);
  view.settle();
  expect([prompt(), view.first]).toEqual([11, 18]);
  view.showOlder(18); // its own first lines, which leave
  expect(parseFloat(older()?.style.height ?? "")).toBeGreaterThan(17 * view.grid.height);
  await answer();
  expect(older()).toBeNull(); // it has drawn others
  expect(view.first).toBe(0);
});

it.each([
  ["near its top", 3, 0],
  ["in the middle", 20, 8],
  ["over the line of tmux", 29, 18],
])("keeps in the box the cursor of such a program, %s", async (_, row, first) => {
  await print(`\x1b[?1049h\x1b[30;1Hstate\x1b[${row};1H`);
  roomFor(12);
  view.settle();
  expect(view.first).toBe(first);
  expect(prompt()).toBeLessThan(12);
});

it("gives back the memory of what it drew for the movement", async () => {
  await print(lines(50));
  roomFor(12);
  view.settle();
  view.showOlder(18);
  const canvas = older()?.querySelector("canvas") as HTMLCanvasElement;
  expect(canvas.width).toBeGreaterThan(0);
  view.arrived();
  expect(canvas.width * canvas.height).toBe(0);
});

/** The iPhone: three pixels in a point, so that a line has a third of one. */
const PHONE = { ratio: 3, size: 12, width: 393, height: 520 };
const again = async (how: Parameters<typeof openView>[0]) => {
  shown.free();
  shown = await openView(how);
  ({ view } = shown);
};
/** The engine shows its last lines, with the cursor. */
const isAtEnd = () => {
  const { scroll, rows } = shown.screen.terminal;
  return scroll.above === scroll.total - rows;
};

it("shows the cursor on a screen whose lines are not whole points", async () => {
  await again(PHONE);
  expect(view.grid.height % 1).not.toBe(0);
  const lost: number[] = [];
  await print(lines(60));
  for (let count = 0; count < 9; count++) {
    if (!isAtEnd()) lost.push(count);
    await print(`${count}\r\n$ `);
  }
  expect(lost).toEqual([]);
});

it("does not move what is read when the oldest lines are forgotten", async () => {
  await again({ width: 900, kept: 1000 }); // it forgets about 400 of them at once
  await print(lines(960));
  await shown.scroll(-40 * view.grid.height);
  const read = shown.firstLine();
  const { scroll } = shown.screen.terminal;
  let isFull = false;
  for (let from = 961; from < 1200 && !isFull; from += 20) {
    await print(lines(20, from));
    isFull = shown.screen.terminal.scroll.total < scroll.total;
    expect([from, shown.firstLine()]).toEqual([from, read]);
  }
  expect(isFull).toBe(true);
});

it("does not move what is read in a narrower box, nor when another device has the terminal", async () => {
  await again({ width: 900 });
  const long = Array.from({ length: 80 }, (_, i) => `${i + 1}: ${"word ".repeat(18)}\r\n`).join("");
  await print(long);
  await shown.scroll(-20 * view.grid.height);
  const read = shown.firstLine().slice(0, 12);
  shown.room.width = 450;
  view.resized();
  await answer();
  expect(shown.firstLine()).toContain(read);
  await shown.fit({ columns: 50, rows: 60 });
  expect(shown.firstLine()).toContain(read);
});

it("follows the last line again once the box has grown down to it", async () => {
  await print(lines(80));
  roomFor(12);
  view.settle();
  await answer();
  await shown.scroll(-3 * view.grid.height); // it is not seen any more
  await rest();
  await print("more\r\n$ ");
  expect(prompt()).toBeGreaterThan(12);
  roomFor(30);
  view.settle();
  shown.told();
  await answer();
  await print("and more\r\n$ ");
  expect(prompt()).toBeLessThan(30);
  expect(isAtEnd()).toBe(true);
});

it("follows the last line again once all the lines fit in the box", async () => {
  await print(lines(33));
  roomFor(40);
  view.settle();
  await shown.scroll(-10 * view.grid.height); // before the server gives the other lines
  await rest();
  await answer();
  await print("more\r\n".repeat(12));
  expect(prompt()).toBeLessThan(40);
  expect(isAtEnd()).toBe(true);
});

/** Points between the box and its end. */
const gap = () => shown.most() - shown.box.scrollTop;

it("leaves the last line point by point, for a slow finger or a trackpad", async () => {
  await print(lines(80));
  for (let point = 0; point < 12; point++) await shown.scroll(-1);
  expect(gap()).toBe(12);
  await rest();
  await print("more\r\n$ ");
  expect(gap()).toBe(12 + view.grid.height); // what is read stays
});

it("goes back to its last line when it was hardly moved, and no finger is there", async () => {
  await print(lines(80));
  view.hold(true);
  await shown.scroll(-5);
  await rest();
  expect(gap()).toBe(5);
  view.hold(false);
  await rest();
  expect(gap()).toBe(0);
});

it("does not move what a finger holds, whatever is printed", async () => {
  await print(lines(80));
  const read = shown.firstLine();
  view.hold(true);
  await print(lines(20, 81));
  expect(shown.firstLine()).toBe(read);
  view.hold(false);
  await frame();
  expect([gap(), isAtEnd()]).toEqual([0, true]);
});

it("can be left while a program prints, and stays at the end for who goes down", async () => {
  await print(lines(80));
  for (let from = 81; from < 91; from++) {
    await shown.scroll(-1);
    await print(`${from}\r\n`);
  }
  const read = shown.firstLine();
  await rest();
  await print("more\r\n");
  expect(shown.firstLine()).toBe(read);
  view.toEnd();
  await frame();
  view.hold(true);
  await print(lines(3));
  await shown.scroll(4); // towards the lines that have come meanwhile
  view.hold(false);
  await rest();
  expect(gap()).toBe(0);
});

it("does not wait for the end of a movement to go with the keyboard, nor to go to the last line", async () => {
  await print(lines(80));
  await shown.scroll(-2);
  roomFor(14);
  view.settle();
  await frame();
  expect(prompt()).toBe(13);
  await rest();
  await shown.scroll(-30 * view.grid.height);
  view.toEnd();
  await frame();
  expect(gap()).toBe(0);
});

it("follows the last line after a program that came during a movement", async () => {
  await print(lines(80));
  await shown.scroll(-2);
  await print("\x1b[?1049h\x1b[?1000hpages\x1b[?1000l");
  await print("\x1b[?1049l");
  await print(lines(20));
  expect([gap(), isAtEnd()]).toEqual([0, true]);
});

it("keeps the elements that a finger may touch until it has left", async () => {
  await print(lines(80));
  view.writeNow();
  const count = shown.text.childElementCount;
  view.hold(true);
  await shown.fit({ columns: 80, rows: 10 });
  view.writeNow();
  expect(shown.text.childElementCount).toBe(count);
  expect(shown.text.lastElementChild?.textContent).toBe("");
  view.hold(false);
  view.writeNow();
  expect(shown.text.childElementCount).toBe(11);
});

it("keeps what is read when the letters become larger", async () => {
  await print(lines(80));
  await shown.scroll(-20 * view.grid.height);
  await rest();
  const read = shown.firstLine();
  view.change(17);
  await frame();
  expect(shown.firstLine()).toBe(read);
});

it("comes back from a program at the end, however it was scrolled", async () => {
  await again({ kept: 5000 });
  await print(lines(2600)); // higher than the middle of the box of a program
  await print("\x1b[?1049h\x1b[?1000h\x1b[?1006hpages");
  await shown.scroll(-200);
  await print("\x1b[?1000l\x1b[?1006l\x1b[?1049l");
  await rest(); // where it would go back to the middle
  shown.told();
  await frame();
  expect(isAtEnd()).toBe(true);
});

it("shows at once a menu under the cursor, in the terminal of a larger device", async () => {
  await print("$ ");
  await shown.fit({ columns: 80, rows: 40 });
  roomFor(12);
  view.settle();
  await print(`\x1b[1;1H${"line\r\n".repeat(20)}`);
  await print("\x1b[s\r\nmenu\r\nits last line\x1b[u");
  await frame();
  const last = shown.view.lines().indexOf("its last line");
  expect(shown.placeOf(last)).toBe(11);
});

it("draws older lines rather than none when the keyboard only passes", async () => {
  await print(lines(50));
  roomFor(12);
  view.settle();
  roomFor(30); // closed before the server has answered
  view.settle();
  await shown.fit({ columns: 80, rows: 12 });
  expect([prompt(), older()?.style.top]).toEqual([29, "6px"]);
  await answer();
  expect([prompt(), older()]).toEqual([29, null]);
});

const select = (node: Node | null) => {
  const chosen = getSelection();
  if (node) chosen?.selectAllChildren(node);
  else chosen?.removeAllRanges();
  document.dispatchEvent(new Event("selectionchange"));
};

it("lets go of what a finger has selected when it scrolls, or nothing would be drawn", async () => {
  const { matchMedia } = globalThis;
  globalThis.matchMedia = (query) =>
    Object.assign(matchMedia(query), query.includes("coarse") && { matches: true });
  await print(lines(80));
  view.writeNow();
  select(shown.text.firstElementChild);
  const read = view.first;
  await shown.scroll(-10 * view.grid.height);
  expect(getSelection()?.isCollapsed).not.toBe(false);
  expect(view.first).toBe(read - 10);
  globalThis.matchMedia = matchMedia;
});

it("draws nothing under what a finger selects, then all that came", async () => {
  const { matchMedia } = globalThis;
  globalThis.matchMedia = (query) =>
    Object.assign(matchMedia(query), query.includes("coarse") && { matches: true });
  await print("$ first");
  view.writeNow();
  select(shown.text.firstElementChild);
  await print("\r\n$ second");
  expect(view.lines()[1]).toBe("");
  // The keyboard closes: it is not the user who scrolls.
  roomFor(20);
  view.scrolled();
  await frame();
  expect(getSelection()?.isCollapsed).toBe(false);
  expect(view.lines()[1]).toBe("");
  // Nor does the box move under the finger that selects.
  const { transform } = shown.text.style;
  await print(lines(60));
  view.resized();
  await frame();
  expect(shown.text.style.transform).toBe(transform);
  select(null);
  await frame();
  await answer();
  expect(prompt()).toBe(19);
  globalThis.matchMedia = matchMedia;
});

it("does nothing any more once it is freed", () => {
  view.free();
  const asked = vi.spyOn(globalThis, "requestAnimationFrame");
  select(null);
  expect(asked).not.toHaveBeenCalled();
  asked.mockRestore();
});

it("waits for the end of a picture that a program draws in several times", async () => {
  await print("before");
  await print("\x1b[?2026h\x1b[2J\x1b[Hhalf");
  expect(view.lines()[0]).toBe("before");
  await print(" of it\x1b[?2026l");
  expect(view.lines()[0]).toBe("half of it");
  await print("\x1b[?2026h\x1b[2J\x1b[Hand it dies");
  await rest();
  expect(view.lines()[0]).toBe("and it dies");
});

it("says what it has drawn, for a server that waits for it", async () => {
  await print("hello");
  expect(shown.sent.at(-1)).toEqual({ do: "drawn", id: 1, place: 5 });
});

it("gives the wheel to a program that reads it, and goes back to the middle without a finger", async () => {
  await print("\x1b[?1049h\x1b[?1000h\x1b[?1006hpages");
  const middle = shown.box.scrollTop;
  view.hold(true);
  await shown.scroll(3 * view.grid.height);
  expect(shown.typed.map((keys) => keys.replace("\x1b", ""))).toEqual([expect.stringMatching(/^\[<65;\d+;\d+M$/)]);
  await rest();
  expect(shown.box.scrollTop).not.toBe(middle); // a finger is there: it would stop the movement
  view.hold(false);
  await rest();
  expect(shown.box.scrollTop).toBe(middle);
  await print("\x1b[?1000l\x1b[?1006l"); // `less`: the arrows take its place
  await shown.scroll(-2 * view.grid.height);
  expect(shown.typed.slice(1)).toEqual(["\x1b[A", "\x1b[A"]);
});
