/** One terminal, as this page knows it: the bytes come in, the engine reads them, and a view shows
 * the result when there is one. */

import type { Begin } from "../api/types";
import type { Link } from "./link";
import { Terminal, type Colors, type Engine } from "./engine";

export interface Size {
  columns: number;
  rows: number;
}

/** What shows it on the page. */
export interface Shower {
  /** That fits in its room. */
  fits: () => Size;
  /** In the next picture of the browser. */
  draw: () => void;
  /** To the last line. */
  toEnd: () => void;
}

/** Rows: with less, an agent breaks the lines that it draws again. The view then shows the last ones. */
const LEAST = 6;
/** What the terminal needs, for a box that has room for less than that. */
const sizeFor = ({ columns, rows }: Size): Size => ({ columns, rows: Math.max(LEAST, rows) });

const encoder = new TextEncoder();

export class Screen {
  readonly terminal: Terminal;
  shower: Shower | null = null;
  /** The bytes that the engine has read, and those that have come: after a cut, some come twice. */
  private place = -1;
  private arrived = -1;
  private told = -1;
  /** Before it, everything is the past: nobody waits for an answer, and nothing rings. */
  private live = 0;
  private isPast = false;
  private asked = "";

  constructor(
    readonly id: number,
    private readonly link: Link,
    engine: Engine,
    colors: Colors,
    kept: number,
    /** Bytes of the past that the page asks for. */
    private readonly wanted: number,
    private readonly on: {
      read: (screen: Screen) => void;
      copy: (text: string) => void;
    },
  ) {
    this.terminal = new Terminal(engine, 80, 24, colors, kept, {
      answer: (bytes) => {
        if (!this.isPast) link.type(id, bytes, true);
      },
      bell: () => undefined,
      copy: (text) => {
        if (!this.isPast) on.copy(text);
      },
    });
  }

  // On the page

  show(shower: Shower) {
    this.shower = shower;
    this.watch();
  }

  hide(shower: Shower) {
    if (this.shower !== shower) return;
    this.shower = null;
    this.link.send({ do: "leave", id: this.id });
  }

  /** Again after each cut: it goes on where it was. */
  watch() {
    if (!this.shower) return;
    const size = sizeFor(this.shower.fits());
    this.asked = `${size.columns} ${size.rows}`;
    this.link.send({
      do: "watch",
      id: this.id,
      place: this.place,
      wanted: this.wanted,
      ...size,
    });
  }

  /** The room of the view has changed. The engine follows when the server says so. */
  resized() {
    if (!this.shower) return;
    const size = sizeFor(this.shower.fits());
    if (`${size.columns} ${size.rows}` === this.asked) return;
    this.asked = `${size.columns} ${size.rows}`;
    this.link.send({ do: "size", id: this.id, ...size });
  }

  // From the server

  begin({ place, live, fresh, modes, columns, rows }: Begin) {
    this.live = live;
    this.arrived = this.told = place;
    if (fresh) {
      this.terminal.reset();
      this.fit({ columns, rows });
      this.isPast = true;
      this.terminal.write(encoder.encode(modes));
      this.isPast = false;
      this.place = place;
    } else if (place === this.place) this.fit({ columns, rows });
    this.shower?.draw();
  }

  fit({ columns, rows }: Size) {
    const { terminal } = this;
    if (this.arrived < this.place) return; // it was already done
    if (terminal.cols === columns && terminal.rows === rows) return;
    terminal.resize(columns, rows, 8, 16);
    this.shower?.draw();
  }

  read(bytes: Uint8Array) {
    const known = Math.max(0, this.place - this.arrived);
    this.arrived += bytes.length;
    const fresh = bytes.subarray(known);
    if (fresh.length) {
      const past = Math.max(0, Math.min(fresh.length, this.live - this.place));
      this.isPast = true;
      this.terminal.write(fresh.subarray(0, past));
      this.isPast = false;
      this.terminal.write(fresh.subarray(past));
      this.place += fresh.length;
      this.on.read(this);
    }
    if (this.shower) this.shower.draw();
    else this.tell();
  }

  /** The server only sends more to a page that keeps up. */
  tell() {
    if (this.arrived === this.told) return;
    this.told = this.arrived;
    this.link.send({ do: "drawn", id: this.id, place: this.arrived });
  }

  // To the server

  /** False when nothing was sent. `isAnswer`: the user did not do it here, so that the size of the
   * terminal stays the one of the device that is used. */
  type(bytes: Uint8Array | string, isAnswer = false): boolean {
    const data = typeof bytes === "string" ? encoder.encode(bytes) : bytes;
    return !data.length || this.link.type(this.id, data, isAnswer);
  }

  free() {
    if (this.shower) this.link.send({ do: "leave", id: this.id });
    this.shower = null;
    this.terminal.free();
  }
}
