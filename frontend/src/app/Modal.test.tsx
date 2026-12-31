/** A window above the page: how it leaves, and what closes it or not. */

import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pretend } from "../test/finger";
import { Modal } from "./Modal";

const place = document.createElement("main");
const onClose = vi.fn();
const draw = (content: string | null) => {
  void act(() => {
    render(
      <Modal class="win" title="name" content={content} isForm onClose={onClose}>
        {(text) => (
          <form>
            <h2 id="name">{text}</h2>
            <input />
          </form>
        )}
      </Modal>,
      place,
    );
  });
};
const box = () => place.querySelector("dialog") as HTMLDialogElement;
const field = () => place.querySelector("input") as HTMLInputElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  pretend({ moves: true });
  document.body.replaceChildren(place);
  onClose.mockClear();
});
afterEach(() => {
  void act(() => {
    render(null, place);
  });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("leaves with its content and the keyboard, from where the finger has left it", () => {
  draw("one");
  field().focus();
  box().classList.add("held");
  box().style.transform = "translateY(80px)";
  draw(null);
  expect([box().open, box().className, box().style.transform]).toEqual([true, "win out", ""]);
  expect(box().textContent).toBe("one");
  expect(document.activeElement).not.toBe(field());
  void act(() => {
    vi.advanceTimersByTime(300);
  });
  expect([box().open, box().className, box().textContent]).toEqual([false, "win", ""]);
});

it("comes back whole when it opens again while it leaves", () => {
  draw("one");
  draw(null);
  draw("two");
  void act(() => {
    vi.advanceTimersByTime(1000);
  });
  expect([box().open, box().className, box().textContent]).toEqual([true, "win", "two"]);
});

it("forgets where a finger has left it, and does not move for who has asked for calm", () => {
  draw("one");
  box().style.setProperty("--fall", "80px");
  draw(null);
  draw("two");
  expect(box().style.getPropertyValue("--fall")).toBe("");
  expect(box().className).toBe("win");
  draw(null);
  pretend({ moves: false });
  draw("three");
  expect(box().className).toBe("win at-once");
});

it("does not keep for what is written another content than its own", () => {
  draw("one");
  field().dispatchEvent(new Event("input", { bubbles: true }));
  draw("two");
  press(box(), "touch");
  expect(onClose).toHaveBeenCalledTimes(1);
});

/** From one place to another: the keyboard that comes may move the window under the finger. */
function press(from: Element, pointerType: string, to = from) {
  from.dispatchEvent(Object.assign(new Event("pointerdown", { bubbles: true }), { pointerType }));
  to.dispatchEvent(new MouseEvent("click", { bubbles: true }));
}

it.each(["touch", "mouse"])("is closed by a press beside it, until something is written (%s)", (pointer) => {
  const bounce = vi.spyOn(Element.prototype, "animate");
  draw("one");
  press(field(), pointer);
  press(field(), pointer, box());
  expect(onClose).not.toHaveBeenCalled();
  press(box(), pointer);
  expect(onClose).toHaveBeenCalledTimes(1);

  field().dispatchEvent(new Event("input", { bubbles: true }));
  press(box(), pointer);
  expect([onClose.mock.calls.length, bounce.mock.calls.length]).toEqual([1, 1]);
  box().dispatchEvent(new Event("cancel", { cancelable: true })); // Escape
  expect(onClose).toHaveBeenCalledTimes(2);
});
