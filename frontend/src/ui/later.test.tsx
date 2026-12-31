/** Code whose file does not come: no connection, or another version of the site. */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { watchReload } from "../test/reload";

let reload: ReturnType<typeof watchReload>;
let answer: () => Promise<Response>;
const load = vi.fn<() => Promise<() => null>>();

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(performance, "now").mockReturnValue(10_000);
  reload = watchReload();
  load.mockReset().mockRejectedValue(new Error("404"));
  answer = () => Promise.resolve(new Response("the page"));
  vi.stubGlobal("fetch", () => answer());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** What draws the page asks for it each time. */
async function begin() {
  const { begin: start } = await import("../app/control");
  const { later } = await import("./later");
  const get = later(load);
  const drawn: unknown[] = [];
  start(() => drawn.push(get()));
  await vi.advanceTimersByTimeAsync(100);
  return drawn;
}

it("asks again until it comes", async () => {
  const drawn = await begin();
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3000);
  expect(load).toHaveBeenCalledTimes(2);
  const found = () => null;
  load.mockResolvedValue(found);
  await vi.advanceTimersByTimeAsync(3000);
  expect(drawn.at(-1)).toBe(found);
  await vi.advanceTimersByTimeAsync(9000);
  expect(load).toHaveBeenCalledTimes(3);
  expect(reload).not.toHaveBeenCalled(); // the page is new: it would never end
});

it("loads a page again when it is old and the site answers", async () => {
  vi.spyOn(performance, "now").mockReturnValue(3_600_000);
  await begin();
  expect(reload).not.toHaveBeenCalled(); // it may be for an instant
  // Safari would show its own page of error.
  answer = () => Promise.reject(new Error("offline"));
  await vi.advanceTimersByTimeAsync(3000);
  answer = () => Promise.resolve(new Response("", { status: 502 }));
  await vi.advanceTimersByTimeAsync(3000);
  expect(reload).not.toHaveBeenCalled();
  answer = () => Promise.resolve(new Response("the page"));
  await vi.advanceTimersByTimeAsync(3000);
  expect(reload).toHaveBeenCalled();
});
