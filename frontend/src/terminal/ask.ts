/** What the screen of a terminal says to its user, read from its text. */

import type { Inside } from "../api/types";

/** A key that answers, and what it means. */
export interface Answer {
  name: string;
  keys: string;
}

const YES_NO = /[[(]\s*(y|yes)\s*\/\s*(n|no)\s*(?:\/[^)]*?)?[\])]+\s*[?:]?\s*$/i;
const PASSWORD = /(password|passphrase|passcode|mot de passe)\b[^:]*:\s*\**$/i;
/** "❯ 1. Yes", as Claude Code and Codex write them. */
const CHOICE = /^[\s│|]*([❯›>▌*]?)\s*(\d)[.)]\s+(\S.*?)[\s│|]*$/;
const MOST = 4;

export const wantsPassword = (line: string) => PASSWORD.test(line);

/** "Do you want to continue? [Y/n]": two buttons. `isLine`: the program waits for a whole line. */
export function yesOrNo(line: string, isLine: boolean): Answer[] {
  const [, yes, no] = YES_NO.exec(line) ?? [];
  if (!yes || !no) return [];
  // "yes" in full letters is what ssh wants.
  const end = isLine || yes.length > 1 ? "\r" : "";
  return [
    { name: "Yes", keys: yes.toLowerCase() + end },
    { name: "No", keys: no.toLowerCase() + end },
  ];
}

/** Another place where something is written: the menu above it is only a text. */
const ELSEWHERE = /^[\s│|]*[❯›>▌](\s|$)/;

/** Lines above a menu that say what it is for, such as the command that an agent wants to run. */
const ABOVE = 8;

/** The last menu of the screen whose choices have a number, when one of them is pointed at. */
export function menuOf(lines: string[]): Asking {
  let answers: Answer[] = [];
  let isPointed = false;
  let first = 0;
  for (const [y, line] of lines.entries()) {
    const [, pointer, digit, words] = CHOICE.exec(line) ?? [];
    if (!digit || !words) {
      if (ELSEWHERE.test(line)) [answers, isPointed] = [[], false];
      continue;
    }
    if (digit === "1") [answers, isPointed, first] = [[], false, y];
    if (Number(digit) !== answers.length + 1) continue;
    answers.push({ name: words, keys: digit });
    isPointed ||= !!pointer;
  }
  if (!isPointed || answers.length < 2) return NOTHING;
  const about = lines.slice(Math.max(0, first - ABOVE), first + answers.length).join(" ");
  // Without what moves by itself: a clock, a sign that turns, the arrow of the menu.
  const question = about
    .replace(/(?<![\p{L}\p{N}_])\d[\d.,:]*[a-z%]{0,3}(?![\p{L}\p{N}_])/gu, " ")
    .replace(/[^\p{L}\p{N}_./-]+/gu, " ");
  return { answers: answers.slice(0, MOST), question };
}

interface Asking {
  answers: Answer[];
  /** What is asked: the answers of another question are other buttons. */
  question: string;
}
const NOTHING: Asking = { answers: [], question: "" };

export interface Situation extends Asking {
  /** The one in front. */
  program: string;
  /** What the phone shows: a field for a password, for a message to an agent, for a command; or
   * nothing, when the program reads each key. */
  field: "password" | "message" | "line" | "keys";
  /** The shell waits for a command. */
  isShell: boolean;
}

export function situationOf(seen: {
  inside: Inside;
  isTmux: boolean;
  /** The program has the whole window. */
  isWhole: boolean;
  /** Before the cursor. */
  line: string;
  /** Of the screen. */
  lines: string[];
}): Situation {
  const { inside, isTmux, isWhole, line, lines } = seen;
  const { program, free, typing } = inside;
  const all = { program, isShell: false, ...NOTHING };
  // Letters that are shown are not those of a password, whatever a log says.
  if (typing === "hidden" || (typing === "read" && !free && wantsPassword(line))) {
    return { ...all, field: "password" };
  }
  // A shell at its prompt reads each key. When it reads whole lines, one of its own commands asks.
  if (free && typing !== "shown") return { ...all, field: "line", isShell: true };
  const answers = yesOrNo(line, typing === "shown");
  const asking = answers.length ? { answers, question: line } : menuOf(lines);
  if (/^(claude|codex)$/.test(program)) return { ...all, field: "message", ...asking };
  const readsKeys = takesKeys(program) || (isWhole && !isTmux);
  return { ...all, field: readsKeys ? "keys" : "line", ...asking };
}

/** `me@vps:~/projects$ ls`, when the shell has no marks. */
const PROMPT = /^(?:\([^)]*\) )*[\w.-]+@[\w.-]+:[^$#]*[$#](?: (.*))?$/;
/** The command after a prompt; `null`: this line does not have one. */
export function typedAfterPrompt(line: string): string | null {
  const found = PROMPT.exec(line.trimEnd());
  return found ? (found[1] ?? "").trim() : null;
}

/** A command and what it printed, in the text of a session of tmux. */
export function outputIn(lines: string[], command: string): string[] | null {
  const at = lines.findLastIndex((line) => typedAfterPrompt(line) === command);
  if (at < 0 || !command) return null;
  const length = lines.slice(at + 1).findIndex((line) => typedAfterPrompt(line) !== null);
  const printed = lines.slice(at + 1, length < 0 ? undefined : at + 1 + length);
  while (printed.length && !printed.at(-1)?.trim()) printed.pop();
  return printed;
}

const LINK = /https?:\/\/[^\s"'<>`│]+/g;
/** The address written around a place of a text. */
export function linkAround(text: string, at: number): string | null {
  for (const { 0: found, index } of text.matchAll(LINK)) {
    const link = found.replace(/[.,;:!?)\]}]+$/, (end) =>
      end.startsWith(")") && found.includes("(") ? ")" : "",
    );
    if (at >= index && at < index + link.length) return link;
  }
  return null;
}

/** The commands typed before that go with what is written, those that start with it first. */
export function suggest(past: string[], written: string, most = 8): string[] {
  const text = written.trimStart();
  if (!text) return past.slice(0, most);
  const starts = past.filter((line) => line.startsWith(text) && line !== text);
  const low = text.toLowerCase();
  const others = past.filter(
    (line) => !line.startsWith(text) && line.toLowerCase().includes(low),
  );
  return [...starts, ...others].slice(0, most);
}

/** Programs that take the whole window of tmux and read each key. */
const WHOLE = /^(n?vim?|view|nano|emacs|micro|helix|hx|htop|btop|top|less|more|man|tig|lazygit|ncdu|nvtop|watch|fzf|mc|ranger)$/;
export const takesKeys = (program: string) => WHOLE.test(program);
