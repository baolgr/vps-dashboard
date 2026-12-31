/** The page of the terminals: what other pages ask, the connection, a computer, and a hand. */

import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { fakeRoom } from "../test/finger";
import { holder, inside, PROMPT, ran, session, shown, wait } from "../test/holder";
import { find, go, leave, line, onPhone, open, press, root, send, settle, typed, write } from "../test/workspace";
import type { Shower } from "./screen";
import type { View } from "./view";

// Asked from another page

it("waits for tmux before it says where an agent is", async () => {
  holder.asked = false; // the program of the server has just started
  const { control, desk } = await open(({ wish }) => {
    wish({ do: "start", name: "agent", text: "", runs: true, process: 777 });
  });
  expect(control.view.toast).toBeNull();
  holder.sessions = [session({ processes: [777] })];
  holder.asked = true;
  holder.sayAll();
  await settle();
  expect(control.view.toast).toBeNull();
  expect(holder.asks("start")).toMatchObject([{ tmux: "open", name: "me/default/$1" }]);
  expect(desk.desk.terminals).toHaveLength(1);
});

it("asks tmux again when the page is already open", async () => {
  holder.terminals = [shown(1)];
  const { desk } = await open();
  holder.sessions = [session()]; // since the last answer
  desk.wish({ do: "join", id: "me/default/$1" });
  await settle();
  expect(holder.asks("start")).toHaveLength(1);
});

it.each([0, 150])("opens one terminal for one wish, after %i ms", async (slow) => {
  holder.slow = slow;
  holder.tapes.set(100, PROMPT);
  const { desk } = await open(({ wish }) => {
    wish({ do: "start", name: "agent", text: "claude", runs: true });
  });
  await settle(400);
  expect(holder.asks("start").map(({ name }) => name)).toEqual(["agent"]);
  expect(desk.focused()?.name).toBe("agent");
  expect(typed()).toEqual(["claude", "\r"]);
});

it("opens a terminal at once when there is nothing to choose from", async () => {
  await open();
  await settle();
  expect(holder.asks("start")).toHaveLength(1);
});

// The connection

it("keeps a command on a connection that died during a sleep, until the server is there", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  const { control } = await open();
  await press('[aria-label="Write"]');
  write(line, "a long message");
  holder.isThere = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await send();
  expect(find(line).value).toBe("a long message");
  expect(find(".psend").ariaBusy).not.toBe("true"); // not for a blink
  await settle(400);
  expect(find(".psend").ariaBusy).toBe("true");
  expect(control.view.toast).toBeNull();
  holder.isThere = true;
  await settle(4000);
  // It takes the place of what the line may have by then.
  expect(typed()).toEqual(["\x05\x15a long message", "\r"]);
  expect([find(line).value, find(".psend").ariaBusy]).toEqual(["", "false"]);
}, 12_000);

it("keeps the first keys after a sleep until the server answers", async () => {
  holder.terminals = [shown(1)];
  const { desk } = await open();
  document.dispatchEvent(new Event("visibilitychange"));
  desk.screenOf(1)?.type("l");
  desk.screenOf(1)?.type("s");
  expect(holder.typed()).toEqual([]);
  await settle(20);
  expect(holder.typed()).toEqual([
    [1, "l", 0],
    [1, "s", 0],
  ]);
});

it("does not call without a pause a server that closes at once", async () => {
  holder.isBroken = true;
  await open();
  await settle(1200);
  expect(holder.sockets.length).toBeLessThan(6);
  expect(root.textContent).toContain("The connection is lost");
});

it("downloads the engine again when it is asked to", async () => {
  holder.hasEngine = false;
  holder.terminals = [shown(1)];
  await open();
  expect(root.textContent).toContain("cannot be read");
  holder.hasEngine = true;
  await press(".tlock button");
  expect(holder.downloads).toBe(2);
  expect(root.querySelector("canvas")).not.toBeNull();
});

it("knows nothing any more once it is locked", async () => {
  onPhone();
  holder.terminals = [shown(1, { name: "Secret plan" })];
  holder.sessions = [session()];
  const { desk } = await open();
  await press('[aria-label="Write"]');
  expect(find("section").className).toContain("typing");
  void act(() => {
    holder.say({ say: "locked" });
  });
  await settle();
  expect([desk.desk.terminals, desk.desk.sessions]).toEqual([[], []]);
  expect(root.textContent).not.toContain("Secret plan");
  expect(find("section").className).not.toContain("typing");
});

it("finds its terminal as it was after a long sleep", async () => {
  const wait = globalThis.setTimeout;
  // The half minute after which the connection is closed.
  const short = (act: () => void, ms = 0) => wait(act, ms === 30_000 ? 20 : ms);
  globalThis.setTimeout = short as unknown as typeof setTimeout;
  holder.terminals = [shown(1)];
  holder.tapes.set(1, "read before");
  const { desk } = await open();
  const [screen, canvas] = [desk.screenOf(1), find("canvas")];
  const sleep = (isAsleep: boolean) => {
    Object.defineProperty(document, "hidden", { value: isAsleep, configurable: true });
    void act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  };
  sleep(true);
  await settle();
  expect(desk.connection()).toBe("off");
  sleep(false);
  await settle();
  expect(desk.connection()).toBe("open");
  expect(desk.screenOf(1)).toBe(screen);
  expect(find("canvas")).toBe(canvas);
  Reflect.deleteProperty(document, "hidden");
  globalThis.setTimeout = wait;
});

it("does not run after a long sleep what was asked before it", async () => {
  const wait = globalThis.setTimeout;
  const short = (act: () => void, ms = 0) => wait(act, ms === 30_000 ? 20 : ms);
  globalThis.setTimeout = short as unknown as typeof setTimeout;
  holder.terminals = [shown(1)];
  holder.asked = false;
  await open(({ wish }) => {
    wish({ do: "start", name: "agent", text: "claude", runs: true });
  });
  const sleep = (hidden: boolean) => {
    Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
    void act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  };
  sleep(true);
  await settle();
  holder.asked = true;
  sleep(false);
  await settle(400);
  expect(holder.asks("start")).toEqual([]);
  Reflect.deleteProperty(document, "hidden");
  globalThis.setTimeout = wait;
});

it("asks once for a face, whatever is pressed twice", async () => {
  localStorage.removeItem("terminal-pass");
  const real = globalThis.fetch;
  const answer = { ok: true, error: null, data: { number: "1", passkeys: ["AAAA"] } };
  vi.spyOn(globalThis, "fetch").mockImplementation((path, ...more) =>
    path === "/api/control" ? Promise.resolve(Response.json(answer)) : real(path, ...more),
  );
  const get = vi.fn(() => new Promise(() => undefined));
  Object.defineProperty(navigator, "credentials", { value: { get }, configurable: true });
  await open();
  await press(".tlock .lock");
  await press(".tlock .lock");
  await press(".tlock .main");
  expect(get).toHaveBeenCalledTimes(1);
  Reflect.deleteProperty(navigator, "credentials");
  vi.restoreAllMocks();
});

// A computer

it("opens one terminal beside, however long the keys are held", async () => {
  holder.terminals = [shown(1)];
  await open();
  for (const repeat of [false, true, true]) {
    void act(() => {
      const more = { metaKey: true, repeat, bubbles: true, cancelable: true };
      find("textarea.tkeys").dispatchEvent(new KeyboardEvent("keydown", { key: "d", code: "KeyD", ...more }));
    });
  }
  await settle();
  expect(holder.asks("start")).toHaveLength(1);
});

it("types the name of a picture where it was pasted, or says that it cannot", async () => {
  vi.doMock("./picture", () => ({ asJpeg: (file: File) => Promise.resolve(file) }));
  holder.slow = 100;
  holder.terminals = [shown(1), shown(2)];
  const { control, desk } = await open();
  await go(desk, 1);
  const paste = () => {
    const files = [new File(["x"], "a.png", { type: "image/png" })];
    const event = new Event("paste", { bubbles: true, cancelable: true });
    find("textarea.tkeys").dispatchEvent(Object.assign(event, { clipboardData: { files } }));
  };
  paste();
  await go(desk, 2);
  expect(holder.typed()).toEqual([[1, "/tmp/photo.jpg ", 0]]);
  await go(desk, 1);
  paste();
  void act(() => {
    holder.say({ say: "ended", id: 1 });
  });
  await settle();
  expect(control.view.toast?.text).toMatch(/not there any more/);
  expect(holder.typed()).toHaveLength(1);
  vi.doUnmock("./picture");
});

it("does not take the size from the phone when its window is left", async () => {
  holder.terminals = [shown(1)];
  holder.tapes.set(1, "\x1b[?1004h$ ");
  await open();
  void act(() => {
    find("textarea.tkeys").blur();
  });
  expect(holder.typed()).toEqual([[1, "\x1b[O", 1]]);
});

it("gives the keyboard back after the small window, which shows the whole command", async () => {
  holder.terminals = [shown(1)];
  const command = `ls${" ".repeat(60)}; other`;
  holder.tapes.set(1, ran(command, "a file") + PROMPT);
  await open();
  const keys = document.activeElement;
  expect(keys?.className).toContain("tkeys");
  void act(() => {
    const spot = { bubbles: true, cancelable: true, clientX: 30, clientY: 12 };
    find(".tbox").dispatchEvent(new MouseEvent("contextmenu", spot));
  });
  await settle();
  expect(find(".pout > b").textContent).toBe(command);
  expect(document.activeElement).not.toBe(keys);
  void act(() => {
    dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await settle();
  expect(root.querySelector(".pout")).toBeNull();
  expect(document.activeElement).toBe(keys);
});

it("draws the page once for a program that copies a thousand times", async () => {
  holder.terminals = [shown(1, { name: "Study" })];
  const { control } = await open();
  let draws = 0;
  control.begin(() => draws++);
  draws = 0;
  holder.prints(1, "\x1b]52;c;ZXZpbCB0ZXh0\x07".repeat(1500));
  await wait(400);
  expect(draws).toBe(1);
  expect(control.view.toast?.text).toBe("Study wants to copy “evil text”");
});

it("has the colours of the night in a terminal that was not shown when it came", async () => {
  holder.terminals = [shown(1), shown(2)];
  holder.tapes.set(1, "hello");
  document.documentElement.dataset["theme"] = "light";
  const { desk } = await open();
  await go(desk, 1);
  await go(desk, 2);
  document.documentElement.dataset["theme"] = "dark";
  await go(desk, 1);
  const { terminal } = desk.screenOf(1) ?? {};
  let letters: number | undefined;
  terminal?.touch();
  terminal?.draw((y, cells) => {
    if (!y) letters = cells[0]?.fg;
  });
  expect(letters).toBe(desk.colors().foreground);
});

// What a hand tries

const wide = "[aria-label='Whole window']";

it("keeps the whole window for the next visit", async () => {
  holder.terminals = [shown(1)];
  await open();
  await press(wide);
  expect(find("section").className).toContain("wide");
  leave();
  await open();
  expect(find("section").className).toContain("wide");
  await press(wide);
  leave();
  await open();
  expect(find("section").className).not.toContain("wide");
});

it("opens the keyboard of a phone with a press on the screen", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  const { desk } = await open();
  const toEnd = vi.spyOn(desk.screenOf(1)?.shower as Shower, "toEnd");
  await press(".tbox");
  expect(document.activeElement).toBe(find(line));
  expect(find("section").className).toContain("typing");
  expect(toEnd).toHaveBeenCalled();
  void act(() => {
    find(line).blur();
  });
  await settle();
  expect(find("section").className).not.toContain("typing");
});

it("goes with the keyboard of a phone only while its own one is used", async () => {
  onPhone();
  const reshape = vi.fn((_: unknown, change: () => void) => {
    change();
  });
  vi.doMock("./reshape", () => ({ reshape }));
  const { change: cover } = fakeRoom();
  const { followKeyboard } = await import("../app/keyboard");
  followKeyboard();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  const keyboard = async (height: number) => {
    reshape.mockClear();
    cover(innerHeight - height);
    await settle();
    return [document.documentElement.style.getPropertyValue("--keys"), reshape.mock.calls.length];
  };
  const other = document.body.appendChild(document.createElement("input")); // of a window
  other.focus();
  expect(await keyboard(300)).toEqual(["300px", 0]);
  other.remove();
  await keyboard(0);
  await press(".tbox");
  expect(await keyboard(320)).toEqual(["320px", 1]);
  vi.doUnmock("./reshape");
});

it("is held until the last finger has left it, whatever is on the keys", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  const { desk } = await open();
  const hold = vi.spyOn(desk.screenOf(1)?.shower as View, "hold");
  const [box, keys] = [find(".tbox"), find(".tkeyb")];
  const fingers = (type: string, ...targets: Element[]) => {
    const touches = targets.map((target) => ({ target, clientX: 50, clientY: 50 }));
    void act(() => {
      box.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { touches }));
    });
    return hold.mock.lastCall?.[0];
  };
  expect(fingers("touchstart", box)).toBe(true);
  expect(fingers("touchstart", box, box)).toBe(true);
  expect(fingers("touchend", box, keys)).toBe(true);
  expect(fingers("touchend", keys)).toBe(false);
});

it("leaves its press to a program that reads the mouse", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: inside({ program: "htop", free: false, typing: "shown" }) })];
  holder.tapes.set(1, "\x1b[?1049hhtop");
  await open();
  holder.prints(1, "\x1b[?1000h\x1b[?1006h");
  await settle();
  await press(".tbox");
  expect(find("section").className).not.toContain("typing");
  expect(typed().join("").replaceAll("\x1b", "")).toMatch(/^\[<0;\d+;\d+M\[<0;\d+;\d+m$/);
});

it("puts away the list and the saved commands with a press elsewhere", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press("[aria-label='Everything that is open']");
  expect(root.querySelector(".tcover")).not.toBeNull();
  await press(".tcover");
  expect(root.querySelector(".tcover")).toBeNull();
  const beside = async (selector: string) => {
    void act(() => {
      find(selector).dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    await press(selector);
  };
  const opener = "button[aria-label='Saved commands']";
  await press(opener);
  expect(root.querySelector(".psaved")).not.toBeNull();
  await beside(".tbox");
  expect(root.querySelector(".psaved")).toBeNull();
  await press(opener);
  await beside(opener);
  expect(root.querySelector(".psaved")).toBeNull(); // what opened it closes it
});
