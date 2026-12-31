/** From the keyboard of a Mac, or the row of keys of a phone, to what the engine calls each key. */

import type { Key } from "../api/types";
import { MODS, type Press } from "./engine";

const CODES: Record<string, number> = {
  Backquote: 1,
  Backslash: 2,
  BracketLeft: 3,
  BracketRight: 4,
  Comma: 5,
  Equal: 16,
  IntlBackslash: 17,
  Minus: 46,
  Period: 47,
  Quote: 48,
  Semicolon: 49,
  Slash: 50,
  Space: 63,
};
const NAMES: Record<string, number> = {
  Backspace: 53,
  Enter: 58,
  Tab: 64,
  Delete: 68,
  End: 69,
  Home: 71,
  Insert: 72,
  PageDown: 73,
  PageUp: 74,
  ArrowDown: 75,
  ArrowLeft: 76,
  ArrowRight: 77,
  ArrowUp: 78,
  Escape: 120,
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`F${i + 1}`, 121 + i])),
};
const [DIGIT_0, LETTER_A] = [6, 20];

/** The letter comes first: on a French keyboard, A is where the code says Q. */
function numberOf(key: string, code: string): number {
  if (/^[a-z]$/i.test(key)) return LETTER_A + key.toLowerCase().charCodeAt(0) - 97;
  if (/^[0-9]$/.test(key)) return DIGIT_0 + Number(key);
  return NAMES[key] ?? CODES[code] ?? 0;
}

const press = (key: number, mods = 0, text = ""): Press => ({ action: "press", key, mods, text });
const control = (letter: string) =>
  press(LETTER_A + letter.charCodeAt(0) - 97, MODS.ctrl, letter);

/** What a Mac does in its other windows, in the words of a shell. */
const MAC: Record<string, Press> = {
  ArrowLeft: control("a"),
  ArrowRight: control("e"),
  Backspace: control("u"),
};

/** `null`: the key is for the browser, or for the keyboard itself (an accent that waits for its
 * letter). */
export function pressOf(event: KeyboardEvent): Press | null {
  const { key, code, metaKey, ctrlKey, altKey, shiftKey } = event;
  const isUp = event.type === "keyup";
  // 229: nothing else says, in Safari, that this key has only ended an accent.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  if (event.isComposing || event.keyCode === 229 || key === "Dead" || key === "Unidentified") return null;
  if (metaKey) return isUp ? null : (MAC[key] ?? null);
  const isLetter = [...key].length === 1;
  // With Option, a French keyboard writes { } [ ] | \ and ~.
  const isAlt = altKey && !(isLetter && !ctrlKey);
  const number = numberOf(key, code);
  if (!isLetter && !number) return null;
  const mods =
    (shiftKey ? MODS.shift : 0) | (ctrlKey ? MODS.ctrl : 0) | (isAlt ? MODS.alt : 0);
  return {
    action: isUp ? "release" : event.repeat ? "repeat" : "press",
    key: number,
    mods,
    text: isLetter ? key : "",
  };
}

/** Option and an arrow go from word to word, as in Ghostty on a Mac. */
export const wordKey = ({ altKey, key, type }: KeyboardEvent): string | null =>
  altKey && type === "keydown"
    ? ({ ArrowLeft: "\x1bb", ArrowRight: "\x1bf" }[key] ?? null)
    : null;

export const typed = (letter: string, isControl = false): Press =>
  press(numberOf(letter, ""), isControl ? MODS.ctrl : 0, letter);

export interface PhoneKey {
  /** What is written on it, when it is not a drawing. */
  name: string;
  /** What it does, for the settings and for a screen reader. */
  words: string;
  /** `null`: it sends nothing by itself. */
  press: Press | null;
  /** Held down, it is pressed again and again. */
  repeats?: boolean;
}

export const PHONE_KEYS: Record<Key, PhoneKey> = {
  esc: { name: "esc", words: "Escape", press: press(120) },
  tab: { name: "tab", words: "Tab", press: press(64) },
  ctrl: { name: "ctrl", words: "Control, for the next key", press: null },
  up: { name: "↑", words: "Up", press: press(78), repeats: true },
  down: { name: "↓", words: "Down", press: press(75), repeats: true },
  left: { name: "←", words: "Left", press: press(76), repeats: true },
  right: { name: "→", words: "Right", press: press(77), repeats: true },
  enter: { name: "", words: "Enter", press: press(58) },
  stop: { name: "^C", words: "Stop the program", press: control("c") },
  quit: { name: "^D", words: "Quit the program", press: control("d") },
  clear: { name: "^L", words: "Clear the screen", press: control("l") },
  search: { name: "^R", words: "Search the last commands", press: control("r") },
  pause: { name: "^Z", words: "Pause the program", press: control("z") },
  "page-up": { name: "pg↑", words: "One page up", press: press(74), repeats: true },
  "page-down": { name: "pg↓", words: "One page down", press: press(73), repeats: true },
  home: { name: "home", words: "Start of the line", press: press(71) },
  end: { name: "end", words: "End of the line", press: press(69) },
  slash: { name: "/", words: "Slash", press: typed("/") },
  pipe: { name: "|", words: "Pipe", press: typed("|") },
  tilde: { name: "~", words: "Tilde", press: typed("~") },
  dash: { name: "-", words: "Dash", press: typed("-") },
  saved: { name: "", words: "Saved commands", press: null },
};
export const SHIFT_TAB = press(64, MODS.shift);
export const BACKSPACE = press(53);
export const ENTER = press(58);
