/** A window whose buttons stay over its end. */

import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { merge } from "../api/dashboard";
import type { Budgets } from "../api/types";
import { SCALING, state } from "../test/state";
import { BudgetForm } from "./BudgetForm";
import { Ends } from "./Window";

let resize: () => void;
let shown: string[];
const place = document.createElement("main");
const find = (selector: string) => place.querySelector(selector) as HTMLElement;
const draw = (content: ComponentChildren) => {
  void act(() => {
    render(<dialog open>{content}</dialog>, place);
  });
};

beforeEach(() => {
  document.body.replaceChildren(place);
  shown = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    shown.push(this.textContent || this.id);
  });
  vi.stubGlobal("ResizeObserver", class {
    constructor(told: () => void) {
      resize = told;
    }
    observe = () => undefined;
    disconnect = () => undefined;
  });
});
afterEach(() => {
  void act(() => {
    render(null, place);
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("never leaves the field that is written behind its buttons", () => {
  draw(
    <>
      <input id="limit" />
      <Ends>
        <button>Save</button>
      </Ends>
    </>,
  );
  const [box, field] = [find("dialog"), find("input")];
  vi.spyOn(find(".ends"), "offsetHeight", "get").mockReturnValue(79);
  const at = (element: Element, top: number, bottom: number) =>
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ top, bottom } as DOMRect);
  at(box, 40, 324);
  at(field, 250, 296);
  resize();
  expect(box.style.getPropertyValue("--ends")).toBe("79px");
  expect(shown).toEqual([]); // nothing is written
  field.focus();
  resize();
  expect(shown).toEqual(["limit"]);
  at(field, -90, -44); // the finger has sent it away
  resize();
  expect(shown).toEqual(["limit"]);
});

it("shows the first field to fix, also among the advanced ones", async () => {
  const budgets: Budgets = {
    hosts: [{ id: "trillium", name: "Trillium" }],
    settings: [SCALING],
    deleted: [],
  };
  vi.stubGlobal("fetch", (_: string, { body }: { body: string }) => {
    const { name } = JSON.parse((JSON.parse(body) as { command: string }).command) as { name: string };
    const data = name === "budgets" ? budgets : { number: "1", passkeys: ["a"], wrong: {}, refusal: null };
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, data }) });
  });
  draw(<BudgetForm d={merge(state(), null)} name="scaling" />);
  await vi.waitFor(() => {
    expect(place.textContent).toContain("Longest job");
  });
  const write = (name: string, text: string) =>
    act(() => {
      const field = [...place.querySelectorAll("label")].find((label) => label.textContent.startsWith(name));
      const input = field?.querySelector("input") as HTMLInputElement;
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await write("Longest job", "6 h");
  await write("Attempts for a task", "0");
  expect(place.querySelector("small.tb")).toBeNull(); // not while it is written
  await act(() => {
    (find("form") as HTMLFormElement).requestSubmit();
  });
  await vi.waitFor(() => {
    expect(shown).toEqual(["As 06:00:00"]);
  });
  await write("Attempts for a task", "3"); // the window does not go away from the field that is corrected
  expect(shown).toHaveLength(1);
});
