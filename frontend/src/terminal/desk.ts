/** The terminals that this page has: which ones, in which tabs, and what it does with them.
 *
 * The server knows the terminals; each device keeps how it has arranged them. */

import { reason, Refused } from "../api/control";
import type { All, Done, Reader, Said, SessionShown, Shown } from "../api/types";
import { announce, redraw, say } from "../app/control";
import { isTouch } from "../app/keyboard";
import { isNight } from "../app/theme";
import { DAY, NIGHT } from "./colors";
import { nameOf } from "../model/terminals";
import { load, type Engine } from "./engine";
import { ENTER } from "./keys";
import { Link } from "./link";
import { Screen } from "./screen";
import type { Wish } from "./wishes";

/** One terminal, or several side by side. */
export interface Tab {
  ids: number[];
  focus: number;
}

/** Lines that the page keeps of each terminal, and bytes asked when it is opened. */
const KEPT = { touch: { lines: 2_000, bytes: 256 << 10 }, mouse: { lines: 5_000, bytes: 1 << 20 } };
/** Terminals kept in memory while another one is shown. */
const ASIDE = { touch: 1, mouse: 3 };
/** Seconds without anybody before the connection is closed: the server then rests. */
const REST = 30;
const PLACES = "terminal-tabs";

type State = "closed" | "waiting" | "ready";

export const desk = {
  terminals: [] as Shown[],
  sessions: [] as SessionShown[],
  accounts: [] as string[],
  tabs: [] as Tab[],
  front: 0,
  /** The server has said what is open. */
  state: "closed" as State,
  engine: null as Engine | null,
  /** tmux has answered. */
  hasAsked: false,
  /** The engine could not be read. */
  problem: "",
};

export const colors = () => (isNight() ? NIGHT : DAY);

const screens = new Map<number, Screen>();
/** The last shown at the end. */
const recent: number[] = [];
const wishes: Wish[] = [];
let users = 0;
let rest = 0;

const link = new Link({
  onOpen: (accounts) => {
    desk.accounts = accounts;
    for (const screen of screens.values()) screen.watch();
  },
  onSaid: hear,
  onBytes: (id, bytes) => screens.get(id)?.read(bytes),
  onState: () => {
    if (link.state === "locked") hide();
    redraw();
  },
  onMissed: () => {
    say("The connection was lost: the last keys may not have been typed.");
  },
});

export const connection = () => link.state;

/** Without a pass, the page knows nothing of what is open. */
function hide() {
  desk.state = "closed";
  [desk.terminals, desk.sessions] = [[], []];
  for (const id of screens.keys()) forget(id);
}

// Used by a page, or by the quick terminal

/** `isSeen`: false for who only needs the names of what is open. */
export function use(isSeen = true): () => void {
  users++;
  clearTimeout(rest);
  link.open();
  if (isSeen) prepare();
  return () => {
    users--;
    leaveSoon();
  };
}

function prepare() {
  const letters = document.fonts.load('13px "JetBrains Mono"').catch(() => []);
  Promise.all([load(), letters]).then(
    ([engine]) => {
      desk.engine = engine;
      desk.problem = "";
      redraw();
    },
    () => {
      desk.problem = "The terminal cannot be read for now.";
      redraw();
    },
  );
}

function leaveSoon() {
  clearTimeout(rest);
  if (users && !document.hidden) return;
  rest = window.setTimeout(() => {
    link.close();
    if (!users) desk.state = "closed"; // otherwise the page finds its screens as they were
    wishes.length = 0; // too late: nobody waits for them any more
    for (const [id, screen] of screens) if (!screen.shower) forget(id);
  }, REST * 1000);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) leaveSoon();
  else if (users) {
    clearTimeout(rest);
    link.open();
  }
});
addEventListener("online", () => {
  if (users) link.open();
});

export const unlocked = () => {
  link.open();
};
export const retry = () => {
  if (!desk.engine) prepare();
  link.close();
  link.open();
};

// What the server says

function hear(said: Said) {
  if (said.say === "all") know(said);
  else if (said.say === "change") {
    const { terminal } = said;
    const at = desk.terminals.findIndex(({ id }) => id === terminal.id);
    if (at < 0) desk.terminals.push(terminal);
    else desk.terminals[at] = terminal;
    arrange();
  } else if (said.say === "ended") {
    desk.terminals = desk.terminals.filter(({ id }) => id !== said.id);
    forget(said.id);
    arrange();
  } else if (said.say === "begin") screens.get(said.id)?.begin(said);
  else if (said.say === "size") screens.get(said.id)?.fit(said);
  else return;
  if (said.say !== "begin" && said.say !== "size") redraw();
}

function know({ terminals, sessions, asked }: All) {
  desk.terminals = terminals;
  desk.hasAsked = asked;
  desk.sessions = sessions;
  for (const id of screens.keys()) if (!terminalOf(id)) forget(id);
  if (desk.state !== "ready") {
    if (!desk.tabs.length) remember();
    desk.state = "ready";
  }
  arrange();
  if (isKnown()) while (wishes.length) grant(wishes.shift());
}
/** What is open is known, tmux included: the program of the server may just have started. */
export const isKnown = () => desk.state === "ready" && desk.hasAsked && link.state === "open";

export const terminalOf = (id: number) => desk.terminals.find((item) => item.id === id);
export const sessionOf = (id: string | null) =>
  id === null ? undefined : desk.sessions.find((item) => item.id === id);

// The tabs

function remember() {
  try {
    const kept = JSON.parse(localStorage.getItem(PLACES) ?? "null") as Pick<
      typeof desk,
      "tabs" | "front"
    > | null;
    if (kept) [desk.tabs, desk.front] = [kept.tabs, kept.front];
  } catch {
    localStorage.removeItem(PLACES);
  }
}

/** Every terminal has one place, and no place is empty. */
function arrange() {
  const front = desk.tabs[desk.front];
  const known = new Set<number>();
  for (const tab of desk.tabs) {
    tab.ids = tab.ids.filter((id) => terminalOf(id) && !known.has(id));
    for (const id of tab.ids) known.add(id);
    if (!tab.ids.includes(tab.focus)) tab.focus = tab.ids.at(-1) ?? 0;
  }
  const before = desk.tabs.slice(0, desk.front).filter(({ ids }) => ids.length).length;
  desk.tabs = desk.tabs.filter(({ ids }) => ids.length);
  for (const { id } of desk.terminals) {
    if (!known.has(id)) desk.tabs.push({ ids: [id], focus: id });
  }
  const same = front ? desk.tabs.indexOf(front) : -1;
  // The one that ended gives its place to its neighbour.
  desk.front = same >= 0 ? same : Math.max(0, Math.min(before, desk.tabs.length - 1));
  keepPlaces();
}

function keepPlaces() {
  const { tabs, front } = desk;
  localStorage.setItem(PLACES, JSON.stringify({ tabs, front }));
}

export const frontTab = (): Tab | undefined => desk.tabs[desk.front];
export const focused = (): Shown | undefined => {
  const tab = frontTab();
  return tab && terminalOf(tab.focus);
};

export function show(id: number) {
  const at = desk.tabs.findIndex(({ ids }) => ids.includes(id));
  const tab = desk.tabs[at];
  if (!tab) return;
  desk.front = at;
  tab.focus = id;
  keepPlaces();
  redraw();
}

export function step(by: number) {
  const { length } = desk.tabs;
  const tab = desk.tabs[(desk.front + by + length) % length];
  if (tab) show(tab.focus);
}

/** Beside the one that is used. */
export function join(id: number, other: number) {
  for (const tab of desk.tabs) tab.ids = tab.ids.filter((item) => item !== id);
  const tab = desk.tabs.find(({ ids }) => ids.includes(other));
  if (!tab) return;
  tab.ids.splice(tab.ids.indexOf(other) + 1, 0, id);
  tab.focus = id;
  desk.front = desk.tabs.indexOf(tab);
  arrange();
  redraw();
}

/** Back in a tab of its own. */
export function part(id: number) {
  const at = desk.tabs.findIndex(({ ids }) => ids.includes(id));
  const tab = desk.tabs[at];
  if (!tab || tab.ids.length < 2) return;
  tab.ids = tab.ids.filter((item) => item !== id);
  tab.focus = tab.ids[0] ?? 0;
  desk.tabs.splice(at + 1, 0, { ids: [id], focus: id });
  show(id);
}

// The screens

export function screenOf(id: number): Screen | null {
  const { engine } = desk;
  if (!engine || !terminalOf(id)) return null;
  const kept = isTouch() ? KEPT.touch : KEPT.mouse;
  let screen = screens.get(id);
  if (!screen) {
    const on = {
      read: heard,
      copy: (text: string) => {
        copied(id, text);
      },
    };
    screen = new Screen(id, link, engine, colors(), kept.lines, kept.bytes, on);
    screens.set(id, screen);
  }
  const at = recent.indexOf(id);
  if (at >= 0) recent.splice(at, 1);
  recent.push(id);
  return screen;
}

export const toEnd = (id: number) => screens.get(id)?.shower?.toEnd();

function forget(id: number) {
  screens.get(id)?.free();
  screens.delete(id);
  const at = recent.indexOf(id);
  if (at >= 0) recent.splice(at, 1);
}

/** After a change of tab: the terminals left long ago give their memory back. */
export function tidy() {
  const aside = recent.filter((id) => !screens.get(id)?.shower);
  const most = isTouch() ? ASIDE.touch : ASIDE.mouse;
  for (const id of aside.slice(0, Math.max(0, aside.length - most))) forget(id);
}

/** What follows what is written on a screen: the field of the phone, a command to write. */
const listeners = new Set<(id: number) => void>();
export function onRead(listener: (id: number) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function heard({ id }: Screen) {
  for (const listener of listeners) listener(id);
}

/** A program copies something: tmux does, after a selection with the mouse in its terminal. */
let taker: { id: number; take: (text: string) => void } | null = null;
export function takeCopy(next: typeof taker) {
  taker = next;
}
function copied(id: number, text: string) {
  if (taker?.id === id) {
    taker.take(text);
    taker = null;
  } else {
    // A program may say it a thousand times: only the last one counts.
    if (!offered) setTimeout(offer, 250);
    offered = { id, text };
  }
}
let offered: { id: number; text: string } | null = null;
function offer() {
  const { id, text } = offered ?? { id: 0, text: "" };
  offered = null;
  const terminal = terminalOf(id);
  if (!terminal) return;
  const start = text.trim().replace(/\s+/g, " ");
  const said = start.length > 60 ? `${start.slice(0, 60)}…` : start;
  announce({
    text: `${nameOf(terminal, desk.sessions)} wants to copy “${said}”`,
    action: { name: "Copy", run: () => void navigator.clipboard.writeText(text) },
  });
}

// What the user asks

export interface New {
  tmux: "no" | "new" | "open";
  /** Of the terminal, or of the new session; the id of the one to join. */
  name?: string;
  account?: string;
  folder?: string;
  /** Written once the shell waits, and run. */
  text?: string;
  runs?: boolean;
  beside?: number;
}

const ROOM = { columns: 100, rows: 30 };
/** Seconds that the engine has to arrive, and a shell to start, before a text is given up. */
const [ARRIVE, START] = [40, 10];
let starting = 0;

export async function start(asked: New): Promise<number> {
  const { tmux, name = "", folder = "", text, beside } = asked;
  const account = asked.account || (desk.accounts[0] ?? "");
  let id: number;
  starting++;
  try {
    ({ id } = await link.ask({ do: "start", account, folder, tmux, name, ...ROOM }));
    await until(() => !!terminalOf(id), 3);
  } finally {
    starting--;
  }
  if (beside !== undefined && terminalOf(beside)) join(id, beside);
  else show(id);
  if (text) void writeOnceReady(id, text, asked.runs ?? false);
  return id;
}

/** `false`: it did not come in time. */
async function until(isTrue: () => boolean, seconds: number): Promise<boolean> {
  const end = Date.now() + seconds * 1000;
  while (!isTrue()) {
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return true;
}

/** The shell shows its prompt, and nobody has started to write after it. */
function isEmpty(id: number): boolean {
  const screen = screens.get(id);
  if (!screen || !terminalOf(id)?.inside.free) return false;
  const typed = screen.terminal.beingTyped();
  return typed === null ? /[$#%>❯] ?$/.test(screen.terminal.lineBeforeCursor()) : !typed;
}

async function writeOnceReady(id: number, text: string, runs: boolean) {
  // The shell is the program in front before it has read its files: its prompt says more.
  await until(() => screens.has(id), ARRIVE);
  let problem = "The terminal is open, but its command was not written.";
  if (await until(() => isEmpty(id), START)) {
    try {
      await write(id, text, runs, "shell");
      return;
    } catch (why) {
      problem = reason(why);
    }
  }
  announce({
    text: problem,
    action: { name: "Copy it", run: () => void navigator.clipboard.writeText(text) },
  });
}

/** To the end of the line, then all of it away. */
const CLEAR = "\x05\x15";
const decoder = new TextDecoder();
/** Pasted, so that a text of several lines is one command. Nothing is typed when `to` is not in front
 * any more. `runs`: then Enter. `isLine`: it takes the place of what is on the line. */
export async function write(id: number, text: string, runs: boolean, to: Reader, isLine = false) {
  const screen = screens.get(id);
  if (!screen) throw new Refused("This terminal is not there any more: nothing was typed.");
  const { terminal } = screen;
  const keys = decoder.decode(text ? terminal.paste(text) : runs ? terminal.key(ENTER) : undefined);
  await link.write({
    id,
    text: (isLine ? CLEAR : "") + (to === "password" && text ? text : keys),
    runs: runs && !!text,
    to,
  });
  screen.shower?.toEnd();
}

/** Opens a session, or shows the terminal where it already is. */
export async function connect({ id, account }: SessionShown): Promise<void> {
  const open = desk.terminals.find(({ session }) => session === id);
  if (open) show(open.id);
  else await start({ tmux: "open", name: id, account });
}

export const rename = (id: number | string, name: string) =>
  link.ask({ do: "rename", id, name });
export const end = (id: number | string) => link.ask({ do: "end", id });
export const pastOf = async (account: string) =>
  (await link.ask({ do: "past", account })).lines;
export const textOf = async (session: string) =>
  (await link.ask({ do: "text", id: session })).lines;
export async function sendPicture(account: string, picture: Blob): Promise<string> {
  const kind = picture.type === "image/png" ? "png" : "jpg";
  const file = await picture.arrayBuffer();
  const { lines }: Done = await link.ask({ do: "picture", account, kind }, file);
  if (!lines[0]) throw new Refused("The picture did not arrive.");
  return lines[0];
}

// Asked from another page

export function wish(next: Wish) {
  const isInTmux = next.do === "join" || (next.do === "start" && !!next.process);
  if (isKnown() && !isInTmux) {
    grant(next);
    return;
  }
  wishes.push(next);
  if (isInTmux && link.state === "open") {
    desk.hasAsked = false; // a session may have started or ended since
    link.open();
  }
}

function grant(next: Wish | undefined) {
  if (!next) return;
  const failed = (problem: unknown) => {
    announce({ text: problem instanceof Error ? problem.message : "The terminal did not open." });
  };
  if (next.do === "show") show(next.id);
  else if (next.do === "join") {
    const session = sessionOf(next.id);
    if (session) connect(session).catch(failed);
    else failed(new Refused("This session of tmux has ended."));
  } else if (next.do === "write") {
    const now = focused();
    const { text, runs } = next;
    const other = () => start({ tmux: "no", text, runs }).then(() => undefined);
    const here = async () => {
      if (now && (await until(() => isEmpty(now.id), 1.5))) await write(now.id, text, runs, "shell");
      else await other();
    };
    (now?.inside.free ? here() : other()).catch(failed);
  } else {
    const known = next.process ? placeOf(next.process) : undefined;
    if (known) grant(known);
    else if (next.process && !next.text) {
      failed(new Refused("It is open in a window that the dashboard does not have."));
    } else start({ ...next, tmux: "no" }).catch(failed);
  }
}
/** A terminal was asked for, and is not there yet. */
export const hasWish = () => wishes.length > 0 || starting > 0;

/** Where a program already runs. */
export function placeOf(process: number): Wish | undefined {
  const session = desk.sessions.find(({ processes }) => processes.includes(process));
  if (session) return { do: "join", id: session.id };
  const terminal = desk.terminals.find(({ inside }) => inside.process === process);
  return terminal && { do: "show", id: terminal.id };
}
