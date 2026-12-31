/** What a finger does on a window and around a field. */

import { render } from "preact";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeRoom, pretend, size, touch } from "../test/finger";

type Touch = typeof import("./touch");
let lib: Touch;
let closed: number;
let page: AbortController;

beforeEach(async () => {
  vi.resetModules();
  pretend();
  // What the page listens to ends with it.
  page = new AbortController();
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, "addEventListener").mockImplementation((type: string, listener: unknown, how?: unknown) => {
      const options = typeof how === "object" ? how : { capture: how === true };
      add(type, listener as EventListener, { signal: page.signal, ...options });
    });
  }
  vi.stubGlobal("DOMMatrixReadOnly", class {
    m42 = 0;
  });
  closed = 0;
  document.body.innerHTML = "<main></main>";
  lib = await import("./touch");
});
afterEach(() => {
  page.abort();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  void act(() => {
    render(null, document.querySelector("main") as Element);
  });
});

/** A window that comes from the bottom, with a text longer than it. `isFixed`: its style says that
 * nothing else scrolls. */
function openWindow({ holds = false, isFixed = false } = {}) {
  function Box() {
    const box = useRef<HTMLDivElement>(null);
    lib.useFinger(box, { holds: () => holds, onClose: () => closed++ });
    return (
      <div id="box" style={`--from:translateY(100%);touch-action:${isFixed ? "pinch-zoom" : "auto"}`} ref={box}>
        <h2>Title</h2>
        <p style="overflow-y:auto">Text</p>
        <textarea />
      </div>
    );
  }
  void act(() => {
    render(<Box />, document.querySelector("main") as Element);
  });
  const find = (selector: string) => document.querySelector<HTMLElement>(selector) as HTMLElement;
  const [box, heading, text] = [find("#box"), find("h2"), find("p")];
  size(box, { offsetHeight: 600 });
  size(text, { scrollHeight: 2000, clientHeight: 400, scrollTop: 0 });
  return { box, heading, text };
}

/** `by`: points for each of its ten steps, one every 16 ms. */
async function pull(target: Element, by: number, wait = 0): Promise<boolean[]> {
  touch(target, "start", [100, 100]);
  const said: boolean[] = [];
  for (let n = 1; n <= 10; n++) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    said.push(touch(target, "move", [100, 100 + by * n]));
  }
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  touch(target, "end", [100, 100 + by * 10]);
  return said;
}

it("pulls a window with the finger, and closes it when it is thrown", async () => {
  const { box, heading } = openWindow();
  touch(heading, "start", [100, 100]);
  expect(touch(heading, "move", [100, 150])).toBe(true);
  expect(box.style.transform).toBe("translateY(40px)"); // from where it has stopped to tremble
  touch(heading, "end", [100, 150]);
  expect(await pull(heading, 30)).not.toContain(false);
  expect(closed).toBe(1);
});

it("brings the window back when it was hardly pulled", async () => {
  const { box, heading } = openWindow();
  await pull(heading, 5, 150);
  expect(closed).toBe(0);
  expect([box.style.transform, box.className]).toEqual(["", ""]);
});

it("keeps a form where something is written", async () => {
  const { box, heading } = openWindow({ holds: true });
  touch(heading, "start", [100, 100]);
  touch(heading, "move", [100, 210]);
  expect(box.style.transform).toBe("translateY(20px)"); // it resists
  await pull(heading, 60);
  expect(closed).toBe(0);
});

it("lets a text scroll, and pulls the window only from its start", async () => {
  const { box, text } = openWindow();
  expect(await pull(text, -10)).not.toContain(true);
  size(text, { scrollTop: 300 });
  expect(await pull(text, 30)).not.toContain(true);
  expect([closed, box.style.transform]).toEqual([0, ""]);
  size(text, { scrollTop: 0 });
  await pull(text, 30);
  expect(closed).toBe(1);
});

it("never moves the page behind, and leaves two fingers to the zoom", () => {
  const { heading } = openWindow();
  touch(heading, "start", [100, 100]);
  expect(touch(heading, "move", [100, 60])).toBe(true);
  touch(heading, "start", [100, 100], [200, 200]);
  expect(touch(heading, "move", [90, 90], [210, 210])).toBe(false);
});

it("leaves a finger free to go around in a page that is zoomed", () => {
  const { room } = fakeRoom();
  const { box, heading } = openWindow();
  room.scale = 2;
  touch(heading, "start", [100, 100]);
  expect(touch(heading, "move", [100, 300])).toBe(false);
  expect(box.style.transform).toBe("");
  Reflect.deleteProperty(window, "visualViewport");
});

it("brings back a window whose last touch has ended without a word", () => {
  const { box, heading } = openWindow();
  touch(heading, "start", [100, 100]);
  touch(heading, "move", [100, 160]);
  expect(box.className).toBe("held");
  touch(heading, "start", [100, 100]);
  expect([box.className, box.style.transform]).toEqual(["", ""]);
});

it("does not pull a window from beside it", () => {
  const { box } = openWindow();
  touch(box, "start", [100, -80]);
  expect(touch(box, "move", [100, 300])).toBe(false);
  expect(box.style.transform).toBe("");
});

/** One finger, from a point to another: whether its movement was refused to the browser. */
function drag(target: Element, x: number, y: number, last: "end" | "cancel" = "end") {
  touch(target, "start", [100, 100]);
  const isRefused = touch(target, "move", [100 + x, 100 + y]);
  touch(target, last, [100 + x, 100 + y]);
  return isRefused;
}

it.each([true, false])("lets a finger tremble when it presses (style that says it: %s)", (isFixed) => {
  const { box, heading } = openWindow({ isFixed });
  for (const [x, y] of [[0, 1], [1, 0], [2, 3], [-3, -4], [0, 5], [5, 0]] as const) {
    // A press whose movement was refused does nothing in Safari.
    expect(drag(heading, x, y)).toBe(false);
  }
  expect([box.className, closed]).toEqual(["", 0]);
});

it("refuses nothing where the style keeps everything in place, but still pulls", () => {
  const { box, heading } = openWindow({ isFixed: true });
  expect([drag(heading, 0, 9), drag(heading, 0, -60), drag(heading, 60, 5)]).toEqual([false, false, false]);
  touch(heading, "start", [100, 100]);
  expect(touch(heading, "move", [100, 150])).toBe(true);
  expect(box.style.transform).toBe("translateY(40px)");
});

it("leaves to the finger what is selected, and the cursor of a field", async () => {
  const { box, heading } = openWindow();
  getSelection()?.selectAllChildren(heading);
  expect(drag(heading, 0, 300)).toBe(false);
  getSelection()?.removeAllRanges();
  const field = box.querySelector("textarea") as HTMLTextAreaElement;
  field.value = "some words";
  field.focus();
  field.setSelectionRange(0, 4);
  expect(drag(field, 0, 40)).toBe(false);
  field.setSelectionRange(2, 2);
  touch(field, "start", [100, 100]);
  await new Promise((resolve) => setTimeout(resolve, 480)); // it has waited: the cursor follows it
  expect(touch(field, "move", [100, 140])).toBe(false);
  touch(field, "end", [100, 140]);
  expect([document.activeElement, closed]).toEqual([field, 0]);
  expect(drag(field, 0, 40)).toBe(true); // it has not: the keyboard goes down
  expect(document.activeElement).not.toBe(field);
});

it("does not give to a finger the window that comes after the one it held", () => {
  const { box, heading } = openWindow();
  const isUnmoved = () => box.style.transform === "" && !box.classList.contains("held");
  touch(heading, "start", [100, 100]);
  touch(heading, "move", [100, 180]);
  expect(isUnmoved()).toBe(false);
  lib.settle(box); // the answer has come: it leaves
  box.classList.add("out");
  touch(heading, "move", [100, 190]);
  expect(isUnmoved()).toBe(true);
  box.classList.remove("out"); // another one is there
  touch(heading, "move", [100, 700]);
  touch(heading, "end", [100, 700]);
  expect([isUnmoved(), closed]).toEqual([true, 0]);

  box.classList.add("out");
  touch(heading, "start", [100, 100]);
  box.classList.remove("out");
  touch(heading, "move", [100, 700]);
  expect(isUnmoved()).toBe(true);
});

it("brings the window back when the system takes the finger", () => {
  const { box, heading } = openWindow();
  drag(heading, 0, 500, "cancel");
  expect([box.style.transform, closed]).toEqual(["", 0]);
  drag(heading, 0, 500);
  expect(closed).toBe(1);
});

it("only puts the keyboard away with a press beside a field", () => {
  document.body.innerHTML = `<main><input><p>text</p><button>go</button></main>`;
  lib.listenToFingers();
  const [field, text, button] = ["input", "p", "button"].map(
    (one) => document.querySelector(one) as HTMLElement,
  ) as [HTMLElement, HTMLElement, HTMLElement];
  const press = (target: Element, [x, y]: [number, number] = [50, 50]) => {
    touch(target, "start", [50, 50]);
    return touch(target, "end", [x, y]);
  };
  const isWritten = () => document.activeElement === field;
  field.focus();
  expect([press(button), isWritten()]).toEqual([false, true]);
  expect([press(text, [50, 90]), isWritten()]).toEqual([false, true]); // it has scrolled
  // A finger that stops the page does only that.
  const slide = () => document.dispatchEvent(new Event("scroll"));
  touch(text, "start", [50, 50]);
  touch(text, "move", [50, 90]);
  slide();
  touch(text, "end", [50, 90]);
  slide(); // thrown, it goes on
  expect([press(text), isWritten()]).toEqual([false, true]);
  slide(); // by itself, as a terminal that writes
  expect([press(text), isWritten()]).toEqual([true, false]);
  expect(press(text)).toBe(false); // nothing more to close
});

it("closes a menu with a press elsewhere, which does nothing else", () => {
  const seen = vi.fn();
  function Menu() {
    const box = useRef<HTMLDivElement>(null);
    lib.useAway(box, () => closed++, "#opener");
    return (
      <>
        <button id="opener">open</button>
        <p onClick={seen}>text</p>
        <div ref={box}>menu</div>
      </>
    );
  }
  void act(() => {
    render(<Menu />, document.querySelector("main") as Element);
  });
  const press = (selector: string, pointerType: string) => {
    const target = document.querySelector(selector) as Element;
    target.dispatchEvent(
      Object.assign(new MouseEvent("pointerdown", { bubbles: true }), { pointerType }),
    );
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  };
  press("div", "touch");
  press("#opener", "touch"); // what opens it closes it, too
  expect(closed).toBe(0);
  press("p", "touch");
  expect([closed, seen.mock.calls.length]).toEqual([1, 0]);
  press("p", "mouse");
  expect([closed, seen.mock.calls.length]).toEqual([2, 1]);
  // The finger has closed it, then has scrolled: it has not clicked, and the next press is another one.
  const target = document.querySelector("p") as Element;
  target.dispatchEvent(
    Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientX: 300 }), { pointerType: "touch" }),
  );
  press("p", "mouse");
  expect([closed, seen.mock.calls.length]).toEqual([4, 2]);
});

it("closes a menu over the keyboard before the keyboard", () => {
  function Menu() {
    const box = useRef<HTMLDivElement>(null);
    const [isOpen, setOpen] = useState(true);
    const away = useRef<HTMLDivElement>(null);
    lib.useAway(isOpen ? box : away, () => {
      setOpen(false);
    });
    return (
      <>
        <input />
        <p>text</p>
        {isOpen && <div ref={box}>menu</div>}
      </>
    );
  }
  lib.listenToFingers();
  void act(() => {
    render(<Menu />, document.querySelector("main") as Element);
  });
  const find = (selector: string) => document.querySelector<HTMLElement>(selector);
  const [field, text] = [find("input"), find("p")] as [HTMLElement, HTMLElement];
  /** As Safari: no click when the end of the touch was refused. */
  const press = (x: number) => {
    const place = { bubbles: true, cancelable: true, clientX: x, clientY: 50, detail: 1 };
    void act(() => {
      text.dispatchEvent(
        Object.assign(new MouseEvent("pointerdown", place), { pointerType: "touch" }),
      );
    });
    touch(text, "start", [x, 50]);
    if (!touch(text, "end", [x, 50])) text.dispatchEvent(new MouseEvent("click", place));
    return [find("div") !== null, document.activeElement === field];
  };
  field.focus();
  expect(press(50)).toEqual([false, true]);
  expect(press(200)).toEqual([false, false]);
});

it("changes nothing that nobody asked under a finger, on a page that slides or that moves", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  const { moves } = await import("./still");
  lib.listenToFingers();
  const change = vi.fn();
  vi.advanceTimersByTime(5000);
  lib.atRest(change);
  expect(change).toHaveBeenCalledTimes(1); // at once

  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  lib.atRest(change);
  vi.advanceTimersByTime(1000);
  expect(change).toHaveBeenCalledTimes(1);
  document.body.dispatchEvent(new Event("pointerup", { bubbles: true }));
  vi.advanceTimersByTime(500);
  expect(change).toHaveBeenCalledTimes(2);

  moves(340);
  lib.atRest(change);
  vi.advanceTimersByTime(300);
  expect(change).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(200);
  expect(change).toHaveBeenCalledTimes(3);

  // Safari ends the pointer of a finger that scrolls, and the finger stays there.
  change.mockClear();
  const point = (type: string) =>
    document.body.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), { pointerType: "touch" }),
    );
  point("pointerdown");
  touch(document.body, "start", [50, 50]);
  point("pointercancel");
  lib.atRest(change);
  vi.advanceTimersByTime(1500);
  expect(change).not.toHaveBeenCalled();
  touch(document.body, "end", [50, 50]);
  // The page goes on by itself.
  for (let n = 0; n < 5; n++) {
    vi.advanceTimersByTime(100);
    document.dispatchEvent(new Event("scroll"));
  }
  expect(change).not.toHaveBeenCalled();
  vi.advanceTimersByTime(400);
  expect(change).toHaveBeenCalledTimes(1);

  // The end of a press can be lost: the page does not wait for ever.
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  lib.atRest(change);
  // Two of them wait: neither takes the place of the other, and none comes twice.
  const other = vi.fn();
  lib.arrive(other);
  lib.atRest(change);
  vi.advanceTimersByTime(1000);
  expect(other).not.toHaveBeenCalled();
  vi.advanceTimersByTime(4000);
  expect([change.mock.calls.length, other.mock.calls.length]).toEqual([2, 1]);
});

it("does not give the second press of a double one to what the first has brought", async () => {
  document.body.innerHTML = `<main><button id="a">open</button><button id="b">confirm</button></main>`;
  lib.listenToFingers();
  const pressed: string[] = [];
  for (const type of ["pointerdown", "click"]) {
    document.addEventListener(type, ({ target }) => pressed.push(`${type} ${(target as Element).id}`));
  }
  const press = (id: string, how: MouseEventInit = {}) => {
    for (const type of ["pointerdown", "click"]) {
      const place = { clientX: 100, clientY: 200, detail: 1, bubbles: true, cancelable: true };
      document.getElementById(id)?.dispatchEvent(new MouseEvent(type, { ...place, ...how }));
    }
    return pressed.splice(0).join(", ");
  };
  const [a, b] = ["pointerdown a, click a", "pointerdown b, click b"];
  expect(press("a")).toBe(a);
  expect(press("a")).toBe(a); // twice the same key: both count
  expect(press("b", { clientX: 108 })).toBe("");
  expect(press("b")).toBe(""); // and the third
  expect(press("b", { clientX: 300 })).toBe(b); // elsewhere: another press
  expect(press("a", { clientX: 300 })).toBe("");
  await new Promise((resolve) => setTimeout(resolve, 370));
  expect(press("a", { clientX: 300 })).toBe(a);
  document.getElementById("b")?.click(); // a key, or the page itself
  expect(pressed.splice(0)).toEqual(["click b"]);
  // Two keys side by side: the first one is still where it was pressed.
  await new Promise((resolve) => setTimeout(resolve, 370));
  const first = document.getElementById("a") as HTMLElement;
  const at = vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 180, 45, 42));
  expect([press("a"), press("b", { clientX: 108 })]).toEqual([a, b]);
  await new Promise((resolve) => setTimeout(resolve, 370));
  press("a");
  at.mockReturnValue(new DOMRect(60, 240, 45, 42)); // it has moved: something else has come
  expect(press("b", { clientX: 108 })).toBe("");
  // A window over the page: the first one is still at its place, behind it.
  await new Promise((resolve) => setTimeout(resolve, 370));
  at.mockReturnValue(new DOMRect(60, 180, 45, 42));
  press("a");
  document.body.append(document.getElementById("b") as HTMLElement);
  expect(press("b", { clientX: 108 })).toBe("");

  // A slow one: its end comes after the time of a double press, and goes with its start.
  press("a", { clientX: 300 });
  const one = (type: string, id: string) =>
    document.getElementById(id)?.dispatchEvent(
      new MouseEvent(type, { clientX: 300, clientY: 200, detail: 1, bubbles: true, cancelable: true }),
    );
  one("pointerdown", "b");
  await new Promise((resolve) => setTimeout(resolve, 370));
  one("click", "b");
  expect(pressed.splice(0)).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 370));
  one("pointerdown", "b");
  one("click", "b");
  expect(pressed.splice(0)).toEqual(["pointerdown b", "click b"]);
});

it("does not close with a double press what the first press has opened", async () => {
  document.body.innerHTML = `<main><input><p>text</p></main>`;
  lib.listenToFingers();
  const [field, text] = ["input", "p"].map((one) => document.querySelector(one) as HTMLElement) as [
    HTMLElement,
    HTMLElement,
  ];
  const place = { clientX: 50, clientY: 50, detail: 1, bubbles: true };
  text.dispatchEvent(new MouseEvent("click", place));
  field.focus(); // what the press does
  touch(text, "start", [50, 50]);
  touch(text, "end", [50, 50]);
  expect(document.activeElement).toBe(field);
  await new Promise((resolve) => setTimeout(resolve, 370));
  touch(text, "start", [50, 50]);
  touch(text, "end", [50, 50]);
  expect(document.activeElement).not.toBe(field);
});
