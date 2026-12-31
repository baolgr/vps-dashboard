/** The connection to the program that holds the terminals. One serves the whole page, and it comes
 * back by itself: a phone loses it each time it sleeps. */

import { Refused } from "../api/control";
import type { Asked, Done, Said } from "../api/types";

/** Kept by the browser of this device until it is over. The server only knows what it looks like. */
const PASS = "terminal-pass";
export interface Pass {
  secret: string;
  until: number;
}

export function pass(): Pass | null {
  try {
    const kept = JSON.parse(localStorage.getItem(PASS) ?? "null") as Pass | null;
    return kept && kept.until > Date.now() / 1000 ? kept : null;
  } catch {
    return null;
  }
}
export function keepPass(next: Pass | null) {
  if (next) localStorage.setItem(PASS, JSON.stringify(next));
  else localStorage.removeItem(PASS);
}

/** Seconds before each new try. */
const PAUSES = [0, 0.5, 1, 2, 4, 8];
/** Seconds without a word from the server, after a question, before the connection is made again. */
const PATIENCE = 4;
/** Seconds without a word after a key, before the server is asked whether it is there. */
const SILENCE = 1;
/** Seconds that a connection lasts before the pauses start again from the first one. */
const LASTS = 5;
const TIMEOUT = 20;
/** Seconds that a picture may take on a slow network. Nothing passes before it. */
const UPLOAD = 60;
/** Seconds that a text waits for the server: much later, as after a sleep, nobody expects it. */
const EXPIRES = 15;
/** The server closes the older connection of this page: what was given up is not typed later. */
const PAGE = String(Math.random());

export type LinkState =
  | "off"
  | "opening"
  | "open"
  | "locked"
  /** It does not come back at once: the page says so. */
  | "lost";

export interface Hearing {
  /** The pass was accepted: everything must be asked again. */
  onOpen: (accounts: string[]) => void;
  onSaid: (said: Said) => void;
  onBytes: (id: number, bytes: Uint8Array) => void;
  onState: () => void;
  /** Keys were typed, and perhaps nobody was at the other end. */
  onMissed: () => void;
}

type Question = Extract<Asked, { ask: number }>;
type WithoutNumber<Message> = Message extends unknown ? Omit<Message, "ask"> : never;

export class Link {
  state: LinkState = "off";
  private socket: WebSocket | null = null;
  private tries = 0;
  private timer = 0;
  private doubt = 0;
  private lasting = 0;
  /** Since a key that nothing has followed. */
  private silence = 0;
  private uploads = 0;
  /** Typed while the server has not said that it is still there. */
  private held: Uint8Array<ArrayBuffer>[] = [];
  private number = 0;
  private readonly waiting = new Map<
    number,
    { good: (done: Done) => void; bad: (why: Refused) => void; timer: number }
  >();

  constructor(private readonly hearing: Hearing) {}

  /** Opens it, or makes sure that it still works. */
  open() {
    if (this.state === "open") {
      this.send({ do: "list" });
      this.expect();
      return;
    }
    if (this.socket) return;
    clearTimeout(this.timer);
    this.tries = 0;
    this.connect();
  }

  close() {
    clearTimeout(this.timer);
    this.drop();
    this.become("off");
  }

  private become(state: LinkState) {
    if (state === this.state) return;
    this.state = state;
    this.hearing.onState();
  }

  private connect() {
    const mine = pass();
    if (!mine) {
      this.become("locked");
      return;
    }
    if (this.state !== "lost") this.become("opening");
    const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/terminal`);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    this.expect();
    socket.onopen = () => {
      this.send({ do: "pass", secret: mine.secret });
      this.send({ do: "replace", page: PAGE });
    };
    socket.onmessage = ({ data }: MessageEvent<string | ArrayBuffer>) => {
      if (socket !== this.socket) return;
      clearTimeout(this.doubt);
      clearTimeout(this.silence);
      this.doubt = this.silence = 0;
      if (typeof data === "string") this.hear(JSON.parse(data) as Said);
      else this.hearing.onBytes(new DataView(data).getUint32(0), new Uint8Array(data, 4));
      // After a cut, the server first hears which terminals are shown: it types in no other one.
      for (const keys of this.held.splice(0)) socket.send(keys);
    };
    socket.onclose = () => {
      if (socket === this.socket) this.again();
    };
  }

  private hear(said: Said) {
    if (said.say === "welcome") {
      // A server that closes at once must not be asked again without a pause.
      this.lasting = window.setTimeout(() => {
        this.tries = 0;
      }, LASTS * 1000);
      this.become("open");
      this.hearing.onOpen(said.accounts);
    } else if (said.say === "locked") {
      keepPass(null);
      this.drop();
      this.become("locked");
    } else if (said.say === "done" || said.say === "refused") {
      const question = this.waiting.get(said.ask);
      this.waiting.delete(said.ask);
      clearTimeout(question?.timer);
      if (said.say === "done") question?.good(said);
      else question?.bad(new Refused(said.why));
    } else this.hearing.onSaid(said);
  }

  /** Without an answer soon, nobody is at the other end any more. */
  private expect() {
    if (this.doubt) return;
    this.doubt = window.setTimeout(() => {
      this.doubt = 0;
      if (this.uploads) this.expect();
      else this.again();
    }, PATIENCE * 1000);
  }

  private drop() {
    clearTimeout(this.doubt);
    clearTimeout(this.lasting);
    clearTimeout(this.silence);
    if (this.held.splice(0).length || this.silence) this.hearing.onMissed();
    this.doubt = this.silence = 0;
    const { socket } = this;
    this.socket = null;
    socket?.close();
    for (const { bad, timer } of this.waiting.values()) {
      clearTimeout(timer);
      bad(new Refused("The connection was lost. Look at the terminal before you try again."));
    }
    this.waiting.clear();
  }

  private again() {
    this.drop();
    const pause = PAUSES[Math.min(this.tries, PAUSES.length - 1)] ?? 0;
    this.tries++;
    this.become(this.tries > 2 ? "lost" : "opening");
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.connect();
    }, pause * 1000);
  }

  send(message: Asked) {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** Something whose end the page waits for. `file`: sent just after. */
  ask(message: WithoutNumber<Question>, file?: ArrayBuffer): Promise<Done> {
    if (this.state !== "open") return Promise.reject(new Refused("Not connected."));
    const ask = ++this.number;
    this.send({ ...message, ask });
    if (file) {
      this.uploads++;
      this.socket?.send(join([0, 0, 0, 0], new Uint8Array(file)));
    }
    const seconds = this.uploads ? UPLOAD : TIMEOUT;
    return new Promise<Done>((good, bad) => {
      const timer = window.setTimeout(() => {
        this.waiting.delete(ask);
        bad(new Refused("The VPS does not answer."));
      }, seconds * 1000);
      this.waiting.set(ask, { good, bad, timer });
    }).finally(() => {
      if (file) this.uploads--;
    });
  }

  /** `isAnswer`: the engine answers a program, nobody has typed. False when it is not sent. */
  type(id: number, bytes: Uint8Array, isAnswer = false): boolean {
    if (this.state !== "open" && this.state !== "opening") return false;
    const head = [id >>> 24, (id >>> 16) & 255, (id >>> 8) & 255, id & 255, isAnswer ? 1 : 0];
    const keys = join(head, bytes);
    if (!this.isSure) this.held.push(keys);
    else {
      this.socket?.send(keys);
      if (!isAnswer) {
        this.silence ||= window.setTimeout(() => {
          this.open();
        }, SILENCE * 1000);
      }
    }
    return true;
  }

  /** After a sleep, a dead connection still says that it is open. */
  private get isSure() {
    return this.state === "open" && !this.doubt;
  }

  /** A whole text, for who was in front when it was written: refused when this one has left. It only
   * leaves once the server is there, and has arrived when this ends. */
  async write(text: Omit<WithoutNumber<Extract<Question, { do: "write" }>>, "do">): Promise<void> {
    const end = Date.now() + EXPIRES * 1000;
    for (;;) {
      const isComing = this.state === "open" || this.state === "opening";
      if (!isComing || Date.now() > end) throw new Refused("Not connected: nothing was sent.");
      if (this.isSure) break;
      await new Promise((next) => setTimeout(next, 30));
    }
    const answer = this.ask({ do: "write", ...text });
    this.expect();
    await answer;
  }
}

function join(head: number[], bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(head.length + bytes.length);
  whole.set(head);
  whole.set(bytes, head.length);
  return whole;
}
