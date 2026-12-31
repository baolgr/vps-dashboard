/** Stands for the program of the server that holds the terminals, at the other end of a WebSocket. */

import type { Asked, Inside, Reader, Said, SessionShown, Shown } from "../api/types";
import engine from "../terminal/ghostty-vt.wasm?url&inline";

export const inside = (more: Partial<Inside> = {}): Inside => ({
  program: "bash",
  process: 10,
  folder: "/home/me",
  free: true,
  typing: "read",
  ...more,
});
export const shown = (id: number, more: Partial<Shown> = {}): Shown => ({
  id,
  name: "",
  account: "me",
  since: 1,
  session: null,
  inside: inside(),
  ...more,
});
export const session = (more: Partial<SessionShown> = {}): SessionShown => ({
  id: "me/default/$1",
  name: "work",
  account: "me",
  since: 1,
  windows: 1,
  pages: 1,
  inside: inside(),
  processes: [],
  ...more,
});
/** As `is_read_by` in the server. */
const isReadBy = (reader: Reader, { program, free, typing }: Inside) =>
  ({
    shell: free && typing === "read",
    agent: /^(claude|codex)$/.test(program),
    password: typing === "hidden" || (typing === "read" && !free),
    anyone: true,
  })[reader];

/** What a shell prints around a command, and before the next one. */
export const PROMPT = "\x1b]133;A\x07$ \x1b]133;B\x07";
export const ran = (command: string, printed: string) =>
  `${PROMPT}${command}\r\n\x1b]133;C\x07${printed}\r\n\x1b]133;D;0\x07`;

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const encoder = new TextEncoder();
const fresh = () => ({
  terminals: [] as Shown[],
  sessions: [] as SessionShown[],
  /** tmux has answered. */
  asked: true,
  /** `false`: nothing arrives any more, and nobody says so, as after a sleep. */
  isThere: true,
  /** The engine can be downloaded. */
  hasEngine: true,
  downloads: 0,
  /** It closes just after the pass. */
  isBroken: false,
  /** Milliseconds before a new terminal, or before a picture has arrived. */
  slow: 0,
  /** Milliseconds before the answer to a text. */
  late: 0,
  past: [] as string[],
  /** What each terminal has printed. */
  tapes: new Map<number, string>(),
  sockets: [] as FakeSocket[],
});
export const holder = {
  ...fresh(),
  reset() {
    Object.assign(this, fresh());
  },
  /** Before the page is told. */
  knows(terminal: Shown) {
    const others = holder.terminals.filter(({ id }) => id !== terminal.id);
    holder.terminals = [...others, terminal].sort((a, b) => a.id - b.id);
  },
  get last(): FakeSocket {
    const last = this.sockets.at(-1);
    if (!last) throw new Error("the page has not called");
    return last;
  },
  say: (message: Said) => {
    holder.last.say(message);
  },
  sayAll: () => {
    holder.last.sayAll();
  },
  prints: (id: number, text: string) => {
    holder.last.prints(id, text);
  },
  asks: <Do extends Asked["do"]>(what: Do) =>
    holder.sockets.flatMap(({ asked }) =>
      asked.filter((message): message is Extract<Asked, { do: Do }> => message.do === what),
    ),
  /** The letters that arrived, and 1 when the engine answered by itself. */
  typed: () => holder.sockets.flatMap(({ typed }) => typed),
};

class FakeSocket {
  static readonly OPEN = 1;
  readyState = 0;
  binaryType = "";
  readonly asked: Asked[] = [];
  readonly typed: [number, string, number][] = [];
  /** Letters and questions, in their order. */
  readonly arrived: string[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string | ArrayBuffer }) => void;
  onclose?: () => void;

  constructor() {
    holder.sockets.push(this);
    setTimeout(() => {
      if (!holder.isThere) return;
      this.readyState = 1;
      this.onopen?.();
    }, 1);
  }

  say(message: Said) {
    if (message.say === "change") holder.knows(message.terminal);
    if (holder.isThere) this.onmessage?.({ data: JSON.stringify(message) });
  }
  sayAll() {
    const { terminals, sessions, asked } = holder;
    this.say({ say: "all", terminals: [...terminals], sessions: [...sessions], asked });
  }
  prints(id: number, text: string) {
    const body = encoder.encode(text);
    const whole = new Uint8Array(4 + body.length);
    new DataView(whole.buffer).setUint32(0, id);
    whole.set(body, 4);
    if (holder.isThere) this.onmessage?.({ data: whole.buffer });
  }

  send(data: string | Uint8Array) {
    if (typeof data !== "string") {
      const id = new DataView(data.buffer, data.byteOffset).getUint32(0);
      if (!id) return; // a file
      const letters = new TextDecoder().decode(data.subarray(5));
      if (!holder.isThere) return;
      this.arrived.push(letters);
      this.typed.push([id, letters, data[4] ?? 0]);
      return;
    }
    if (!holder.isThere) return;
    const message = JSON.parse(data) as Asked;
    this.arrived.push(message.do);
    this.asked.push(message);
    queueMicrotask(() => {
      this.answer(message);
    });
  }

  private answer(message: Asked) {
    if (message.do === "pass") {
      this.say({ say: "welcome", until: 9e9, accounts: ["me"] });
      if (holder.isBroken) this.onclose?.();
      else this.sayAll();
    } else if (message.do === "list") this.sayAll();
    else if (message.do === "watch") {
      const tape = holder.tapes.get(message.id) ?? "";
      const place = Math.max(0, message.place);
      const isFresh = message.place < 0;
      const size = { columns: 80, rows: 10 };
      this.say({ say: "begin", id: message.id, place, live: tape.length, fresh: isFresh, modes: "", ...size });
      if (tape.length > place) this.prints(message.id, tape.slice(place));
    } else if (message.do === "write") {
      const { ask, id, to } = message;
      const found = holder.terminals.find((one) => one.id === id);
      if (!found || !isReadBy(to, found.inside)) {
        this.say({ say: "refused", ask, why: `The ${to} is not there: nothing was typed.` });
        return;
      }
      const enter = message.runs ? "\r" : "";
      if (to === "password") this.typed.push([id, message.text + enter, 0]);
      else {
        this.typed.push([id, message.text, 0]);
        if (enter) this.typed.push([id, enter, 0]);
      }
      setTimeout(() => {
        this.say({ say: "done", ask, id, lines: [] });
      }, holder.late);
    } else if (message.do === "picture") {
      setTimeout(() => {
        this.say({ say: "done", ask: message.ask, id: 0, lines: ["/tmp/photo.jpg"] });
      }, holder.slow);
    } else if (message.do === "past") {
      this.say({ say: "done", ask: message.ask, id: 0, lines: holder.past });
    } else if (message.do === "start") {
      setTimeout(() => {
        const terminal = shown(100 + holder.terminals.length, { name: message.name });
        this.say({ say: "done", ask: message.ask, id: terminal.id, lines: [] });
        this.say({ say: "change", terminal });
      }, holder.slow);
    }
  }

  close() {
    this.readyState = 3;
  }
}

/** Before the modules of the page are read. */
export function install() {
  const { fetch } = globalThis;
  Object.assign(globalThis, {
    WebSocket: FakeSocket,
    fetch: (path: unknown) => {
      if (!String(path).includes("wasm")) return Promise.reject(new TypeError("no network"));
      holder.downloads++;
      if (!holder.hasEngine) return Promise.reject(new TypeError("no network"));
      return fetch(engine);
    },
  });
  const sizes = { clientWidth: 800, clientHeight: 400, offsetHeight: 400, offsetWidth: 300 };
  for (const [name, size] of Object.entries(sizes)) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => size });
  }
  Object.defineProperty(HTMLElement.prototype, "offsetParent", {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
}
