import { beforeAll, expect, test } from "vitest";
import { NIGHT } from "./colors";
import { MODS, MODE, NUMBERS, start, Terminal, type Engine, type Hears } from "./engine";
import file from "./ghostty-vt.wasm?url&inline";

let engine: Engine;
beforeAll(async () => {
  engine = await start(fetch(file));
});

const heard = { answers: "", bells: 0, copied: "" };
const hears: Hears = {
  answer: (bytes) => (heard.answers += new TextDecoder().decode(bytes)),
  bell: () => heard.bells++,
  copy: (text) => (heard.copied = text),
};

function make(text = "", cols = 40, rows = 6): Terminal {
  Object.assign(heard, { answers: "", bells: 0, copied: "" });
  const terminal = new Terminal(engine, cols, rows, NIGHT, 100, hears);
  terminal.write(new TextEncoder().encode(text));
  return terminal;
}
const said = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const press = (key: number, mods = 0, text = "") =>
  ({ action: "press", key, mods, text }) as const;

function screen(terminal: Terminal): string[] {
  const lines: string[] = [];
  terminal.draw((y, cells) => {
    lines[y] = cells.map(({ text }) => text || " ").join("").trimEnd();
  });
  return lines;
}

test("the numbers are the ones of this version of the engine", () => {
  const { x } = engine;
  const at = x.ghostty_type_json();
  const memory = new Uint8Array(x.memory.buffer);
  const text = said(memory.slice(at, memory.indexOf(0, at)));
  const { types } = JSON.parse(text) as { types: Record<string, { values: unknown }> };
  for (const [name, numbers] of Object.entries(NUMBERS)) {
    expect(types[name]?.values, name).toMatchObject(numbers);
  }
});

test("draws what changed, and one line more when the page is between two", () => {
  const terminal = make("one\r\ntwo \x1b[1;31mred\x1b[0m\r\n🎈é");
  expect(screen(terminal)).toEqual(["one", "two red", "🎈 é", "", "", ""]);
  terminal.write(new TextEncoder().encode("!"));
  expect(screen(terminal).filter(Boolean)).toEqual(["🎈 é!"]);
  terminal.write(new TextEncoder().encode("\r\na\r\nb\r\nc\r\nd\r\ne"));
  expect(terminal.scroll).toEqual({ total: 8, above: 2 });
  terminal.scrollTo(1);
  expect(terminal.scroll).toEqual({ total: 8, above: 1 });
  expect(screen(terminal)).toEqual(["two red", "🎈 é!", "a", "b", "c", "d", "e"]);
  terminal.scrollTo(null);
  expect(screen(terminal)).toHaveLength(6);
  terminal.free();
});

test("gives the cursor on the line below the screen, and not further", () => {
  const terminal = make("1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n7\r\n$ ");
  const cursor = () => terminal.draw(() => undefined);
  expect(cursor()).toMatchObject({ x: 2, y: 5 });
  terminal.scrollTo(1);
  expect(cursor()).toMatchObject({ x: 2, y: 6 });
  terminal.scrollTo(0);
  expect(cursor()).toBeNull();
  terminal.scrollTo(1);
  terminal.write(new TextEncoder().encode("\x1b[?25l"));
  expect(cursor()).toBeNull(); // the program hides it
  terminal.free();
});

test("keeps as many lines as asked, and forgets the oldest ones", () => {
  const few = make("line\r\n".repeat(5000));
  expect(few.scroll.total).toBeLessThan(1000);
  few.free();
  const many = new Terminal(engine, 200, 50, NIGHT, 5000, hears);
  many.write(new TextEncoder().encode("line\r\n".repeat(20_000)));
  expect(many.scroll.total).toBeGreaterThan(4000);
  expect(many.scroll.total).toBeLessThan(6000);
  many.free();
});

test("answers the programs, rings, and takes what they copy", () => {
  const terminal = make("\x1b[6n\x07\x1b]52;c;aGVsbG8gw6k=\x07");
  expect(heard).toEqual({ answers: "\x1b[1;1R", bells: 1, copied: "hello é" });
  terminal.free();
});

test("knows the modes of the programs", () => {
  const terminal = make();
  expect([terminal.isWhole, terminal.hasMouse, terminal.has(MODE.PASTE)]).toEqual([
    false,
    false,
    false,
  ]);
  terminal.write(new TextEncoder().encode("\x1b[?1049h\x1b[?1002;1006;2004h"));
  expect([terminal.isWhole, terminal.hasMouse, terminal.has(MODE.PASTE)]).toEqual([
    true,
    true,
    true,
  ]);
  const place = { x: 25, y: 45 };
  const letter = { x: 10, y: 20 };
  expect(said(terminal.move("press", "left", place, 0, letter))).toBe("\x1b[<0;3;3M");
  expect(said(terminal.move("motion", "left", { x: 35, y: 45 }, 0, letter))).toBe(
    "\x1b[<32;4;3M",
  );
  expect(said(terminal.move("release", "left", place, 0, letter))).toBe("\x1b[<0;3;3m");
  expect(said(terminal.move("press", "up", place, 0, letter))).toBe("\x1b[<64;3;3M");
  terminal.free();
});

test("writes the keys as the program wants them", () => {
  const terminal = make();
  expect(said(terminal.key(press(20, 0, "a")))).toBe("a");
  expect(said(terminal.key(press(20, MODS.shift, "A")))).toBe("A");
  expect(said(terminal.key(press(22, MODS.ctrl, "c")))).toBe("\x03");
  expect(said(terminal.key(press(78)))).toBe("\x1b[A");
  expect(said(terminal.key(press(58)))).toBe("\r");
  expect(said(terminal.key(press(53)))).toBe("\x7f");
  expect(said(terminal.key(press(64, MODS.shift)))).toBe("\x1b[Z");
  expect(said(terminal.key({ ...press(20, 0, "a"), action: "release" }))).toBe("");
  terminal.write(new TextEncoder().encode("\x1b[?1h")); // as vim does
  expect(said(terminal.key(press(78)))).toBe("\x1bOA");
  terminal.write(new TextEncoder().encode("\x1b[>1u")); // as Claude does
  expect(said(terminal.key(press(58, MODS.shift)))).toBe("\x1b[13;2u");
  terminal.free();
});

test("a text that is pasted cannot end the paste by itself", () => {
  const terminal = make();
  expect(said(terminal.paste("ls\n"))).toBe("ls\r");
  terminal.write(new TextEncoder().encode("\x1b[?2004h"));
  expect(said(terminal.paste("a\nb"))).toBe("\x1b[200~a\nb\x1b[201~");
  expect(said(terminal.paste("a\x1b[201~rm"))).not.toContain("a\x1b[201~");
  terminal.free();
});

const PROMPT = "\x1b]133;A\x07$ \x1b]133;B\x07";
const ran = (text: string, output: string, code = 0) =>
  `${PROMPT}${text}\r\n\x1b]133;C\x07${output}\x1b]133;D;${code}\x07`;

test("finds a command and what it has printed", () => {
  const terminal = make(
    ran("ls", "a\r\nb\r\n") +
      ran("echo a long command that does not fit on one line", "said\r\n") +
      ran("true", "") +
      ran(
        `for i in 1 2; do\r\n\x1b]133;A;k=s\x07> \x1b]133;B\x07echo $i; done`,
        "1\r\n2\r\n",
      ) +
      PROMPT +
      "not run yet",
  );
  const at = (line: number) => {
    const command = terminal.commandAt(line);
    return command && [command.text, terminal.printedBy(command)];
  };
  expect(at(0)).toEqual(["ls", "a\nb"]);
  expect(at(2)).toEqual(["ls", "a\nb"]);
  expect(at(5)).toEqual(["echo a long command that does not fit on one line", "said"]);
  expect(at(6)).toEqual(["true", ""]);
  expect(at(10)).toEqual(["for i in 1 2; do\necho $i; done", "1\n2"]);
  expect(at(11)).toBeNull();
  expect(terminal.lineBeforeCursor()).toBe("$ not run yet");
  terminal.write(new TextEncoder().encode("\r\n\x1b]133;C\x07still running"));
  expect(at(12)).toEqual(["not run yet", "still running"]);
  terminal.free();
});

test("selects letters, words and lines", () => {
  const terminal = make("hello big world\r\nsecond line");
  const at = (x: number, y: number) => ({ x: x * 10 + 1, y: y * 20 + 5 });
  terminal.select("press", at(6, 0), 10, 20);
  terminal.select("drag", { x: 89, y: 5 }, 10, 20);
  terminal.select("release", { x: 89, y: 5 }, 10, 20);
  expect(terminal.selected()).toBe("big");
  terminal.selectNothing();
  expect(terminal.selected()).toBe("");
  terminal.selectAll();
  expect(terminal.selected()).toBe("hello big world\nsecond line");
  terminal.select("press", at(0, 3), 10, 20);
  terminal.select("release", at(0, 3), 10, 20);
  terminal.select("press", at(1, 1), 10, 20);
  terminal.select("release", at(1, 1), 10, 20);
  expect(terminal.selected()).toBe("");
  terminal.select("press", at(1, 1), 10, 20);
  expect(terminal.selected()).toBe("second");
  terminal.select("release", at(1, 1), 10, 20);
  terminal.select("press", at(1, 1), 10, 20);
  expect(terminal.selected()).toBe("second line");
  terminal.free();
});

test("gives the address behind a word", () => {
  const terminal = make("see \x1b]8;;https://example.com/a\x07here\x1b]8;;\x07");
  expect(terminal.linkAt(5, 0)).toBe("https://example.com/a");
  expect(terminal.linkAt(1, 0)).toBeNull();
  terminal.free();
});

test("gives all the lines again to another canvas", () => {
  const terminal = make("one\r\ntwo");
  screen(terminal);
  expect(screen(terminal)).toEqual([]);
  terminal.touch();
  expect(screen(terminal).slice(0, 2)).toEqual(["one", "two"]);
  terminal.free();
});

test("knows what is typed at the prompt", () => {
  const prompt = "\x1b]133;A\x07me@vps:~$ \x1b]133;B\x07";
  const terminal = make(prompt, 16);
  expect(terminal.beingTyped()).toBe("");
  terminal.write(new TextEncoder().encode("git status --short"));
  expect(terminal.beingTyped()).toBe("git status --short");
  terminal.free();
  const bare = make("me@vps:~$ ls");
  expect(bare.beingTyped()).toBeNull();
  bare.free();
});
