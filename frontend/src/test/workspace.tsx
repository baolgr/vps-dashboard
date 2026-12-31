/** The page of the terminals, with the real engine, in front of a server that is not one. */

import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, vi } from "vitest";
import type { Shown } from "../api/types";
import { holder, inside, install, wait } from "./holder";
import { state } from "./state";

install();
let isPhone = false;
/** From now on in this test. */
export const onPhone = () => {
  isPhone = true;
};
const calm = matchMedia;
globalThis.matchMedia = (query) =>
  query.includes("coarse") ? Object.assign(calm(query), { matches: isPhone }) : calm(query);

export let root: HTMLElement;
export let leave: () => void;
beforeEach(() => {
  vi.resetModules();
  holder.reset();
  isPhone = false;
  localStorage.clear();
  localStorage.setItem("terminal-pass", JSON.stringify({ secret: "s", until: 9e9 }));
  delete document.documentElement.dataset["theme"];
  document.body.innerHTML = "<main></main>";
  root = document.querySelector("main") as HTMLElement;
});
afterEach(async () => {
  leave();
  // Its connection would come back in the middle of the next test.
  holder.isThere = true;
  localStorage.clear();
  if (holder.sockets.length) holder.say({ say: "locked" });
  if (holder.isBroken) await wait(2100);
});

export const settle = (ms = 220) =>
  act(async () => {
    await wait(ms);
  });

export type Desk = typeof import("../terminal/desk");
/** Opens the page; `before`: what another page has asked. */
export async function open(before?: (desk: Desk) => void) {
  const control = await import("../app/control");
  const desk = await import("../terminal/desk");
  const { Workspace } = await import("../terminal/Workspace");
  const { merge } = await import("../api/dashboard");
  before?.(desk);
  const d = merge(state(), null);
  control.begin(() => {
    void act(() => {
      render(<Workspace d={d} />, root);
    });
  });
  leave = () => {
    control.begin(() => undefined);
    void act(() => {
      render(null, root);
    });
  };
  await settle();
  return { control, desk };
}

/** A field, or something else that has no value. */
export function find(selector: string): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>(selector);
  if (!found) throw new Error(`nothing is ${selector}`);
  return found;
}
export const press = async (selector: string) => {
  void act(() => {
    find(selector).dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  });
  await settle();
};
export const write = (selector: string, text: string) => {
  void act(() => {
    const field = find(selector);
    field.value = text;
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
  });
};
export const send = async () => {
  void act(() => {
    find("form.pfield").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
};
export const change = async (terminal: Shown) => {
  void act(() => {
    holder.say({ say: "change", terminal });
  });
  await settle();
};
export const go = async (desk: Desk, id: number) => {
  void act(() => {
    desk.show(id);
  });
  await settle();
};
/** What has arrived, in order. */
export const typed = () => holder.typed().map(([, text]) => text);
export const line = "textarea.pline";
export const secret = "input[type=password]";
export const message = "textarea[aria-label^='Message to']";
export const form = "form.pfield";
export const claude = inside({ program: "claude", process: 20, free: false });
export const asking = (program: string) => inside({ program, free: false, typing: "hidden" });
