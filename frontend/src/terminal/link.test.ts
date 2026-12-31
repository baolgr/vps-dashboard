/** The connection: what is written waits for the server, and is never lost without a word. */

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holder, install, shown } from "../test/holder";
import { Link } from "./link";

install();
const hears = {
  onOpen: vi.fn(() => {
    link.send({ do: "watch", id: 1, place: -1, wanted: 0, columns: 80, rows: 24 });
  }),
  onSaid: vi.fn(),
  onBytes: vi.fn(),
  onState: vi.fn(),
  onMissed: vi.fn(),
};
let link: Link;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const text = { id: 1, text: "make", runs: true, to: "shell" } as const;
const letters = new TextEncoder().encode("a");

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.setItem("terminal-pass", JSON.stringify({ secret: "s", until: 9e9 }));
  holder.reset();
  holder.terminals = [shown(1)];
  link = new Link(hears);
  link.open();
});
afterEach(() => {
  link.close();
  vi.useRealTimers();
});

it("writes once the server is there, after it knows which terminals are shown", async () => {
  link.type(1, letters);
  const written = link.write(text);
  expect(holder.typed()).toEqual([]);
  await pass(100);
  await written;
  expect(holder.asks("watch")).toHaveLength(1);
  // The server types nothing in a terminal that the page has not asked to see.
  const { arrived } = holder.last;
  expect(arrived.indexOf("watch")).toBeLessThan(arrived.indexOf("a"));
  expect(holder.typed().map(([, typed]) => typed)).toEqual(["a", "make", "\r"]);
});

it("says that nothing was sent when the server does not come back", async () => {
  await pass(100);
  holder.isThere = false;
  link.open(); // the page is shown again
  link.type(1, letters);
  const problem = link.write(text).catch((why: unknown) => (why as Error).message);
  await pass(3900);
  expect(link.state).toBe("open"); // it may only be slow
  await pass(200);
  expect(link.state).toBe("opening");
  expect(hears.onMissed).toHaveBeenCalledTimes(1); // the letter
  await pass(9000);
  expect(link.state).toBe("lost");
  expect(await problem).toBe("Not connected: nothing was sent.");
  expect(link.type(1, letters)).toBe(false);
  holder.isThere = true;
  await pass(20_000);
  expect(link.state).toBe("open");
  expect(holder.typed()).toEqual([]);
});

it("says that the last keys may be lost, though nothing else was asked", async () => {
  await pass(100);
  link.type(1, letters);
  await pass(900);
  expect(holder.asks("list")).toHaveLength(0);
  holder.prints(1, "a"); // the program has answered
  await pass(5000);
  expect(holder.asks("list")).toHaveLength(0);
  holder.isThere = false;
  link.type(1, letters);
  await pass(5100);
  expect(link.state).toBe("opening");
  expect(hears.onMissed).toHaveBeenCalledTimes(1);
});

it("sends nothing hours after the press, when a phone wakes up", async () => {
  await pass(100);
  holder.isThere = false;
  link.open();
  const problem = link.write(text).catch((why: unknown) => (why as Error).message);
  await pass(100);
  vi.setSystemTime(Date.now() + 3 * 3600_000); // it slept, and no timer went on
  holder.isThere = true;
  holder.sayAll();
  await pass(100);
  expect(await problem).toBe("Not connected: nothing was sent.");
  expect(holder.typed()).toEqual([]);
});

it("waits for a picture on a slow network, and for what is behind it", async () => {
  await pass(100);
  holder.slow = holder.late = 30_000;
  const picture = link.ask({ do: "picture", account: "me", kind: "jpg" }, new ArrayBuffer(9));
  const written = link.write(text);
  await pass(29_000);
  expect(link.state).toBe("open");
  await pass(2000);
  expect((await picture).lines).toEqual(["/tmp/photo.jpg"]);
  await written;
  expect(holder.sockets).toHaveLength(1);
  // Then it is as impatient as before.
  holder.isThere = false;
  link.open();
  await pass(4100);
  expect(link.state).toBe("opening");
});

it("says who it is, so that the server closes its older connection, and does not hear it any more", async () => {
  await pass(100);
  const [first] = holder.sockets;
  holder.isThere = false;
  link.open();
  await pass(3000);
  link.open(); // pressed again: the patience does not start again
  await pass(900);
  holder.isThere = true;
  await pass(200);
  expect([link.state, holder.sockets.length]).toEqual(["open", 2]);
  const [before, now, ...others] = holder.asks("replace").map(({ page }) => page);
  expect(now).toBe(before);
  expect(now).toBeTruthy();
  expect(others).toEqual([]);
  hears.onSaid.mockClear();
  first?.sayAll();
  expect(hears.onSaid).not.toHaveBeenCalled();
});

it("still says that it is lost while it tries again", async () => {
  await pass(100);
  holder.isThere = false;
  link.open();
  await pass(14_000);
  expect(link.state).toBe("lost");
  hears.onState.mockClear();
  await pass(20_000);
  expect(hears.onState).not.toHaveBeenCalled();
});

it("does not say that nothing was sent when it does not know", async () => {
  await pass(100);
  holder.isThere = false;
  const problem = link.write(text).catch((why: unknown) => (why as Error).message);
  await pass(4100);
  expect(await problem).toMatch(/connection was lost. Look at the terminal/);
});
