/** The keys and the field of a phone: what is written goes to who it was written for, or stays. */

import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { size } from "../test/finger";
import { holder, inside, PROMPT, shown } from "../test/holder";
import { asking, change, claude, find, form, go, line, message, onPhone, open, press, root, secret, send, settle, typed, write } from "../test/workspace";

/** What is on the line of the shell goes away first. */
const CLEAR = "\x05\x15";

/** Without the time to answer. */
const hit = async (what: string, event: string) => {
  void act(() => {
    find(what).dispatchEvent(new Event(event, { bubbles: true, cancelable: true }));
  });
  await settle(30);
};

it("gives a password to who has asked for it, and to nobody else", async () => {
  onPhone();
  holder.terminals = [
    shown(1, { inside: asking("sudo") }),
    shown(2, { inside: asking("ssh") }),
  ];
  const { desk } = await open();
  await go(desk, 1);
  await press('[aria-label="Write"]');
  write(secret, "for sudo");
  await go(desk, 2);
  expect(find(secret).value).toBe("");
  write(secret, "for ssh");
  await change(shown(2)); // ssh has given up: the end of it is not written in the command
  expect(find(form).className).toContain("as-password");
  await send();
  expect(holder.typed()).toEqual([]);
  expect(find(secret).value).toBe("");
  expect(find(form).className).toContain("as-line");
  await change(shown(2, { inside: asking("ssh") }));
  write(secret, "for ssh");
  await send();
  expect(holder.typed()).toEqual([[2, "for ssh\r", 0]]);
  write(secret, "for ssh too");
  await change(shown(2, { inside: asking("sudo") }));
  expect(find(secret).value).toBe("");
});

it("types a password as it is, though the shell takes a text in one piece", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: asking("sudo") })];
  holder.tapes.set(1, "\x1b[?2004h");
  await open();
  await press('[aria-label="Write"]');
  write(secret, "mine");
  await send();
  expect(typed()).toEqual(["mine\r"]);
});

it("does not take a log for a question", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: inside({ program: "tail", free: false, typing: "shown" }) })];
  holder.tapes.set(1, "Password: ");
  await open();
  expect(find(form).className).toContain("as-line");
});

it("gives the field the height of its text, not the one it had while it was hidden", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  const area = HTMLTextAreaElement.prototype;
  Object.defineProperty(area, "scrollHeight", {
    configurable: true,
    get(this: Element) {
      return this.closest(".ghost") ? 900 : 38; // one letter a line
    },
  });
  await open();
  await press('[aria-label="Write"]');
  expect(find(line).style.height).toBe("38px");
  Reflect.deleteProperty(area, "scrollHeight");
});

it("measures its field without moving the terminal above it", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  const keys = find(".tkeyb");
  size(keys, { offsetHeight: 131 });
  const heights: string[] = [];
  const field = find(line);
  Object.defineProperty(field, "scrollHeight", {
    get: () => {
      heights.push(keys.style.height);
      return 60;
    },
  });
  write(line, "a long command");
  expect(field.style.height).toBe("60px");
  expect(heights).toEqual(heights.map(() => "131px"));
  expect(keys.style.height).toBe("");
});

it("keeps what is written with its terminal, and sends the whole line once", async () => {
  onPhone();
  holder.terminals = [shown(1), shown(2)];
  holder.tapes.set(1, PROMPT).set(2, PROMPT);
  const { desk } = await open();
  await go(desk, 1);
  await press('[aria-label="Write"]');
  write(line, "rm -r bui");
  await press('[aria-label="Tab"]');
  holder.prints(1, "rm -r bui"); // the shell first repeats it
  await settle(600);
  expect(find(line).value).toBe("rm -r bui");
  holder.prints(1, "ld/");
  await settle(700);
  expect(find(line).value).toBe("rm -r build/");
  await go(desk, 2);
  expect(find(line).value).toBe("");
  await go(desk, 1);
  expect(find(line).value).toBe("rm -r build/");
  await send();
  expect(typed()).toEqual([`${CLEAR}rm -r bui`, "\t", `${CLEAR}rm -r build/`, "\r"]);
});

it("sends nothing more with the second press of a double one", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  write(line, "make");
  const submit = () => {
    void act(() => {
      find(form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  };
  holder.late = 600;
  submit();
  submit();
  await settle(60);
  expect(find(".psend").ariaBusy).toBe("false");
  submit();
  await settle(440);
  expect(find(".psend").ariaBusy).toBe("true"); // the server is slow
  expect(find(line).value).toBe("make");
  await settle(200);
  expect([find(".psend").ariaBusy, find(line).value]).toEqual(["false", ""]);
  submit();
  await settle(400);
  expect(typed()).toEqual([`${CLEAR}make`, "\r"]);
  holder.late = 0;
  submit(); // an empty line that is wanted
  await settle();
  expect(typed().slice(2)).toEqual([`${CLEAR}\r`]);
});

it("answers once, and not the next question", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: inside({ program: "apt", free: false, typing: "shown" }) })];
  holder.tapes.set(1, "Continue? [Y/n] ");
  await open();
  await settle(400);
  const yes = () => [...root.querySelectorAll("button")].find(({ textContent }) => textContent === "Yes");
  void act(() => yes()?.click());
  void act(() => yes()?.click());
  expect(typed()).toEqual(["y\r"]);
  await settle(800);
  expect(yes()?.disabled).toBe(false); // nothing has come: it can be pressed again
  // Another one is there, that the buttons do not know yet; then they do, but the user has not read it.
  holder.prints(1, "y\r\nRemove everything? [y/N] ");
  void act(() => yes()?.click());
  await settle(200);
  void act(() => yes()?.click());
  expect(typed()).toEqual(["y\r"]);
  await settle(400);
  void act(() => yes()?.click());
  expect(typed()).toEqual(["y\r", "y\r"]);
});

it("runs nothing when the line was erased in the field", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, `${PROMPT}rm -r build/`); // typed on the Mac
  await open();
  await press('[aria-label="Write"]');
  expect(find(line).value).toBe("rm -r build/");
  write(line, "");
  await send();
  expect(typed()).toEqual([`${CLEAR}\r`]);
});

it("hears the erase key in each terminal that reads keys", async () => {
  onPhone();
  const vim = inside({ program: "vim", free: false });
  holder.terminals = [shown(1, { inside: vim }), shown(2, { inside: vim })];
  const { desk } = await open();
  await go(desk, 1);
  await press('[aria-label="Write"]');
  await go(desk, 2);
  expect(find(line).value).not.toBe(""); // a phone says nothing of an erase in an empty field
  write(line, "");
  expect(holder.typed()).toEqual([[2, "\x7f", 0]]);
});

it("suggests the commands of this page first, also after the keyboard was closed", async () => {
  onPhone();
  holder.past = ["old command"];
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  write(line, "make test");
  await send();
  await press('[aria-label="Hide the keyboard"]');
  await press('[aria-label="Write"]');
  const suggested = [...root.querySelectorAll(".chips button")].map((chip) => chip.textContent);
  expect(suggested).toEqual(["make test", "old command"]);
});

it("leaves the whole screen when the last terminal ends", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  await open();
  await press('[aria-label="Write"]');
  void act(() => {
    holder.say({ say: "ended", id: 1 });
  });
  await settle();
  expect(find("section").className).not.toContain("typing");
});

// Who is in front changes while something is written

it("ends key by key a line that has begun so, when its program has ended meanwhile", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: inside({ program: "python3", process: 11, free: false }) })];
  await open();
  await press('[aria-label="Write"]');
  await press('[aria-label="Send each key at once"]');
  const type = (text: string) => {
    for (const letter of text) write(line, `x${letter}`);
  };
  type("exit()\necho r");
  await change(shown(1)); // the shell again
  type("m -r x");
  await settle();
  expect(find(form).className).toContain("as-keys");
  type("\n");
  await settle();
  expect(find(form).className).toContain("as-line");
  expect(typed().join("")).toBe("exit()\recho rm -r x\r");
  await press('[aria-label="Send each key at once"]');
  await change(shown(1, { inside: inside({ program: "vim", process: 12, free: false }) }));
  await change(shown(1)); // nothing had begun
  expect(find(form).className).toContain("as-line");
});

it("never gives to the shell what was written for an agent", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: claude })];
  holder.tapes.set(1, PROMPT);
  const { control } = await open();
  await press('[aria-label="Write"]');
  write(message, "reboot");
  holder.knows(shown(1)); // it has just ended, and the page does not know
  await send();
  expect(typed()).toEqual([]);
  expect(control.view.toast?.text).toMatch(/nothing was/);
  await change(shown(1));
  expect(find(form).className).toContain("as-message"); // the field does not change under the fingers
  expect(find(message).value).toBe("reboot");
  expect(find(message).ariaLabel).toBe("Message to claude");
  await press('[aria-label="Hide the keyboard"]');
  await press('[aria-label="Write"]');
  expect(find(form).className).toContain("as-line");
  expect(find(line).value).toBe("");
  write(line, "ls");
  await change(shown(1, { inside: claude })); // another one
  await settle(500);
  expect(find(message).value).toBe("reboot");
  write(message, "");
  await change(shown(1));
  await settle(500);
  expect(find(line).value).toBe("ls");
});

it("types a command only for the shell that it was written for", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  write(line, "rm -r x");
  holder.knows(shown(1, { inside: inside({ program: "vim", process: 12, free: false }) })); // from the Mac
  await send();
  await press('[aria-label="Tab"]');
  expect(typed()).toEqual([]);
  expect(find(line).value).toBe("rm -r x");
});

/** With the keyboard, a letter after the other. */
const strikes = async (selector: string, text: string, pause = 60) => {
  for (const letter of text) {
    const isKeys = find(form).className.includes("as-keys");
    write(selector, isKeys ? `x${letter}` : find(selector).value + letter);
    await settle(pause);
  }
};

it("does not become another field under the fingers", async () => {
  onPhone();
  const vim = inside({ program: "vim", process: 12, free: false });
  holder.terminals = [shown(1), shown(2, { inside: inside({ program: "sleep", free: false, typing: "shown" }) })];
  holder.tapes.set(1, PROMPT);
  const { control, desk } = await open();
  await go(desk, 1);
  await press('[aria-label="Write"]');
  await strikes(line, "ih");
  void act(() => {
    holder.say({ say: "change", terminal: shown(1, { inside: vim }) });
  });
  await strikes(line, "ello");
  expect(find(form).className).toContain("as-line");
  await send(); // it was written for the shell
  expect([typed(), find(line).value]).toEqual([[], "ihello"]);
  await settle(600);
  expect(find(form).className).toContain("as-keys");
  expect(typed()).toEqual([]);

  await go(desk, 2);
  await strikes(line, "ls");
  void act(() => {
    holder.say({ say: "change", terminal: shown(2, { inside: asking("read") }) });
  });
  await strikes(line, " -");
  await send();
  expect(control.view.toast?.text).toMatch(/nothing was sent/);
  await settle(600);
  expect(find(form).className).toContain("as-password");
  expect([typed(), find(secret).value]).toEqual([[], ""]);
  await change(shown(2));
  expect(find(line).value).toBe("ls -"); // kept, for a command
});

it("sends key by key a command that was begun just after a program that reads keys", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: inside({ program: "less", process: 12, free: false }) })];
  await open();
  await press('[aria-label="Write"]');
  await strikes(line, "q");
  void act(() => {
    holder.say({ say: "change", terminal: shown(1) });
  });
  holder.prints(1, PROMPT);
  await strikes(line, "ec");
  holder.prints(1, "ec");
  await settle(700); // the hand stops: the command is still on the line of the shell
  expect(find(form).className).toContain("as-keys");
  await strikes(line, "ho\n");
  holder.prints(1, `ho\r\n\r\n${PROMPT}`);
  await settle(700);
  expect(find(form).className).toContain("as-line");
  expect([typed().join(""), find(line).value]).toEqual(["qecho\r", ""]);
  // The button gives the field at once, with what is on the line.
  await change(shown(1, { inside: inside({ program: "less", process: 13, free: false }) }));
  await strikes(line, "ql");
  void act(() => {
    holder.say({ say: "change", terminal: shown(1) });
  });
  holder.prints(1, "l");
  await settle(100);
  await press('[aria-label="Send each key at once"]');
  expect(find(form).className).toContain("as-line");
  expect(find(line).value).toBe("l");
});

it("replaces what Tab has just written, though nothing shows it yet", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  write(line, "echo REA");
  await hit('[aria-label="Tab"]', "click");
  await hit('[aria-label="Tab"]', "click");
  await hit(form, "submit");
  holder.prints(1, "echo README.md");
  await settle(900);
  expect(typed()).toEqual([`${CLEAR}echo REA`, "\t", `${CLEAR}echo REA`, "\t", `${CLEAR}echo REA`, "\r"]);
  expect(find(line).value).toBe(""); // not the end of what Tab has found
});

it("takes what Tab has found, with the space after it, but not over what was written since", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  write(line, "cat REA");
  await press('[aria-label="Tab"]');
  holder.prints(1, "cat README.md ");
  await settle(600);
  expect(find(line).value).toBe("cat README.md ");
  await press('[aria-label="Tab"]');
  write(line, "cat README.md | wc");
  holder.prints(1, "x");
  await settle(600);
  expect(find(line).value).toBe("cat README.md | wc");
  // Pressed twice on a slow network: once for the shell, or it would list what it can find.
  holder.late = 100;
  const tabs = () => typed().filter((text) => text === "\t").length;
  const before = tabs();
  await hit('[aria-label="Tab"]', "click");
  await press('[aria-label="Tab"]');
  await settle(200);
  expect(tabs()).toBe(before + 1);
  holder.late = 0;
  // The shell is not in front any more: what the line became is not known.
  await press('[aria-label="Tab"]');
  await change(shown(1, { inside: inside({ program: "find", free: false, typing: "shown" }) }));
  await settle(1600);
  expect(find(line).value).toBe("");
});

it("does not take what Tab has found once the line is sent", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  write(line, "cat REA");
  await hit('[aria-label="Tab"]', "click");
  await settle(20);
  holder.late = 800;
  await hit(form, "submit");
  holder.prints(1, "cat README.md ");
  await settle(1000);
  expect(find(line).value).toBe("");
  expect(typed().at(-1)).toBe("\r");
});

it("types no password in a shell that has come back during a sleep", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: asking("sudo") })];
  const { control } = await open();
  await press('[aria-label="Write"]');
  write(secret, "in clear");
  holder.knows(shown(1));
  await send();
  expect(typed()).toEqual([]);
  expect(control.view.toast?.text).toMatch(/nothing was/);
  expect(find(secret).value).toBe("in clear"); // the page still believes that it is asked for
  await change(shown(1));
  await send();
  expect([typed(), find(secret).value]).toEqual([[], ""]);
});

it("keeps what was written after the press, and in another terminal", async () => {
  onPhone();
  holder.terminals = [shown(1), shown(2)];
  holder.tapes.set(1, PROMPT).set(2, PROMPT);
  const { desk } = await open();
  await go(desk, 2);
  await press('[aria-label="Write"]');
  write(line, "for the second");
  await press('[aria-label="Hide the keyboard"]');
  await press('[aria-label="Write"]');
  expect(find(line).value).toBe("for the second");
  await go(desk, 1);
  const submit = () => {
    void act(() => {
      find(form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
  };
  write(line, "make");
  submit();
  write(line, "make test");
  await settle();
  expect([typed(), find(line).value]).toEqual([[`${CLEAR}make`, "\r"], " test"]);
  submit();
  await go(desk, 2);
  expect(typed().slice(2)).toEqual([`${CLEAR} test`, "\r"]);
  expect(find(line).value).toBe("for the second");
  await go(desk, 1);
  expect(find(line).value).toBe("");
});

// What a hand tries

it("runs nothing of a text of several lines before it is sent", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, `\x1b[?2004h${PROMPT}`);
  await open();
  await press('[aria-label="Write"]');
  write(line, "rm a\nrm b");
  await press('[aria-label="Tab"]');
  expect(typed()).toEqual([]);
  write(line, "");
  await press('[aria-label="Send each key at once"]');
  const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), {
    clipboardData: { getData: () => "rm a\nrm b\n" },
  });
  find(line).dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);
  expect(typed()).toEqual(["\x1b[200~rm a\nrm b\n\x1b[201~"]);
  // It is on the line, that ends key by key.
  await change(shown(1, { inside: inside({ program: "python3", process: 11, free: false }) }));
  expect(find(form).className).toContain("as-keys");
});

it("goes through the commands typed before, and back to the one that is written", async () => {
  onPhone();
  holder.past = ["last", "first"];
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  await open();
  await press('[aria-label="Write"]');
  write(line, "mine");
  const seen: string[] = [];
  for (const key of ["Down", "Up", "Up", "Up", "Down", "Down", "Down"]) {
    void act(() => {
      find(`[aria-label="${key}"]`).dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    seen.push(find(line).value);
  }
  expect(seen).toEqual(["mine", "last", "first", "first", "last", "mine", "mine"]);
  find(line).setSelectionRange(0, 0);
  find('[aria-label="Left"]').dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(find(line).selectionStart).toBe(0);
  expect(typed()).toEqual([]);
});

it("does not keep a command that starts with a space, nor what was written in a terminal that has ended", async () => {
  onPhone();
  holder.terminals = [shown(1), shown(2)];
  holder.tapes.set(1, PROMPT).set(2, PROMPT);
  const { desk } = await open();
  const { hasUnsent } = await import("../app/unsent");
  await go(desk, 1);
  await press('[aria-label="Write"]');
  write(line, " export KEY=secret");
  await send();
  expect(root.textContent).not.toContain("secret");
  write(line, "unsent");
  expect(hasUnsent()).toBe(true);
  void act(() => {
    holder.say({ say: "ended", id: 1 });
  });
  expect(hasUnsent()).toBe(false);
});

it("goes back to the last line with what is sent", async () => {
  onPhone();
  holder.terminals = [shown(1)];
  holder.tapes.set(1, PROMPT);
  const { desk } = await open();
  const shower = desk.screenOf(1)?.shower;
  if (!shower) throw new Error("nothing is shown");
  const toEnd = vi.spyOn(shower, "toEnd");
  await press('[aria-label="Write"]');
  write(line, "make");
  await send();
  expect(toEnd).toHaveBeenCalledTimes(1);
  await press('[aria-label="Hide the keyboard"]');
  toEnd.mockClear();
  await press('[aria-label="Stop the program"]');
  expect(toEnd).toHaveBeenCalledTimes(1);
});

it("adds a photo to the message that it was chosen for", async () => {
  onPhone();
  vi.doMock("./picture", () => ({ asJpeg: (file: File) => Promise.resolve(file) }));
  holder.slow = 100;
  holder.terminals = [shown(1, { inside: claude }), shown(2, { inside: claude })];
  const { desk } = await open();
  await go(desk, 1);
  await press('[aria-label="Write"]');
  write(message, "look");
  const field = find("input[type=file]");
  Object.defineProperty(field, "files", { value: [new File(["x"], "a.jpg", { type: "image/jpeg" })] });
  void act(() => {
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  void act(() => {
    desk.show(2);
  });
  await settle(400);
  expect(find(message).value).toBe("");
  await go(desk, 1);
  expect(find(message).value).toBe("look /tmp/photo.jpg ");
  // What is sent while the photo leaves waits for it.
  holder.slow = 300;
  write(message, "and this");
  void act(() => {
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle(50);
  expect(find("label.pside").ariaBusy).toBe("true");
  await send();
  expect(typed()).toEqual([]);
  await settle(300);
  expect([typed(), find(message).value]).toEqual([["and this /tmp/photo.jpg ", "\r"], ""]);
  expect(find("label.pside").ariaBusy).toBe("false");
  vi.doUnmock("./picture");
});

/** A real keyboard. False when the page has kept the key for itself. */
const strike = (selector: string, key: string, more: KeyboardEventInit = {}) =>
  find(selector).dispatchEvent(
    new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...more }),
  );

it("hears a real keyboard in a program that reads each key", async () => {
  onPhone();
  holder.terminals = [shown(1, { inside: inside({ program: "vim", free: false }) })];
  await open();
  await press('[aria-label="Write"]');
  for (const key of ["Escape", "ArrowUp", "Tab"]) expect(strike(line, key)).toBe(false);
  expect(strike(line, "c", { code: "KeyC", ctrlKey: true })).toBe(false);
  expect(typed()).toEqual(["\x1b", "\x1b[A", "\t", "\x03"]);
  // The field hears these ones itself.
  for (const key of ["a", "Enter", "Backspace"]) expect(strike(line, key)).toBe(true);
  expect(typed()).toHaveLength(4);
});

it("hears a real keyboard beside a field, as the keys of the phone", async () => {
  onPhone();
  holder.past = ["last"];
  holder.terminals = [shown(1), shown(2, { inside: claude })];
  holder.tapes.set(1, PROMPT);
  const { desk } = await open();
  await go(desk, 1);
  await press('[aria-label="Write"]');
  void act(() => void strike(line, "ArrowUp"));
  expect(find(line).value).toBe("last");
  expect(strike(line, "ArrowLeft")).toBe(true);
  expect(strike(line, "a", { code: "KeyA", ctrlKey: true })).toBe(true);
  strike(line, "Escape");
  strike(line, "c", { code: "KeyC", ctrlKey: true });
  write(line, "two\nlines");
  expect(strike(line, "ArrowUp")).toBe(true); // from a line to the other
  expect(typed()).toEqual(["\x1b", "\x03"]);
  await go(desk, 2);
  write(message, "hello");
  expect(strike(message, "Enter")).toBe(true); // another line
  expect(strike(message, "ArrowUp")).toBe(true);
  strike(message, "Tab", { shiftKey: true });
  void act(() => void strike(message, "Enter", { metaKey: true }));
  await settle();
  expect(typed().slice(2)).toEqual(["\x1b[Z", "hello", "\r"]);
});
