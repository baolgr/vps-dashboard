/** One terminal in a box that is laid out as Safari does: heights in whole points, and a place that is
 * cut as soon as there is less to scroll. The server gives a new size when the test says so.
 * https://github.com/WebKit/WebKit/blob/main/Source/WebCore/rendering/RenderLayerScrollableArea.cpp */

import { NIGHT } from "../terminal/colors";
import { start, type Engine } from "../terminal/engine";
import file from "../terminal/ghostty-vt.wasm?url&inline";
import type { Link } from "../terminal/link";
import { Screen, type Size } from "../terminal/screen";
import { EDGE, View } from "../terminal/view";

export interface Room {
  /** Pixels in a point. */
  ratio?: number;
  /** Of the letters. */
  size?: number;
  width?: number;
  height?: number;
  /** Lines that the engine keeps. */
  kept?: number;
}

/** A picture of the browser. */
export const frame = () => new Promise((resolve) => setTimeout(resolve, 40));
/** So many lines, then a prompt. */
export const lines = (count: number, from = 1) =>
  Array.from({ length: count }, (_, i) => `${i + from}\r\n`).join("") + "$ ";

let engine: Engine | null = null;
export async function openView({ ratio = 1, size = 13, width = 400, height = 600, kept = 1000 }: Room = {}) {
  engine ??= await start(fetch(file));
  Object.defineProperty(globalThis, "devicePixelRatio", { configurable: true, value: ratio });
  document.body.innerHTML = `<div><div class="tbox"><div></div><div><canvas></canvas><div></div></div></div></div>`;
  const [box, tall, still] = [".tbox", ".tbox > div", ".tbox > div + div"].map(
    (selector) => document.querySelector(selector) as HTMLElement,
  ) as [HTMLElement, HTMLElement, HTMLElement];
  const room = { width, height, top: 0, told: 0 };
  const high = () => Math.round(parseFloat(tall.style.height) || 0);
  const cut = (top: number) => Math.max(0, Math.min(top, high() - room.height));
  // To measure anything makes the browser lay out the page, and cut the place.
  const measured = (element: HTMLElement, name: string, get: () => number, set?: (value: number) => void) => {
    const laidOut = () => {
      room.top = cut(room.top);
      return get();
    };
    Object.defineProperty(element, name, { configurable: true, get: laidOut, ...(set && { set }) });
  };
  measured(tall, "offsetHeight", high);
  measured(box, "clientWidth", () => room.width);
  measured(box, "clientHeight", () => room.height);
  measured(box, "scrollTop", () => room.top, (top) => {
    room.top = cut(Math.trunc(top));
  });

  const sent: Record<string, unknown>[] = [];
  const typed: string[] = [];
  const link = {
    send: (one: Record<string, unknown>) => sent.push(one),
    type: (_: number, bytes: Uint8Array) => typed.push(new TextDecoder().decode(bytes)) > 0,
  };
  const on = { read: () => undefined, copy: () => undefined };
  const screen = new Screen(1, link as unknown as Link, engine, NIGHT, kept, 0, on);
  const canvas = still.children[0] as HTMLCanvasElement;
  const text = still.children[1] as HTMLElement;
  const view = new View(screen, { box, tall, still, canvas, text }, size, () => true);
  /** Of the line of the cursor, or of another one: its place in the box, in lines. */
  const placeOf = (line?: number) => {
    const { scroll, cursor, rows } = screen.terminal;
    return (view.topOf(line ?? scroll.total - rows + cursor.y) - EDGE.y) / view.grid.height;
  };
  /** What the browser says once it has scrolled, or has cut the place. */
  const told = () => {
    room.top = cut(room.top);
    if (room.top === room.told) return;
    room.told = room.top;
    view.scrolled();
  };
  const fit = async (size: Size) => {
    screen.fit(size);
    await frame();
  };
  screen.begin({ say: "begin", id: 1, place: 0, live: 0, fresh: true, modes: "", columns: 80, rows: 24 });
  view.resized();
  await fit(view.fits());
  return {
    screen,
    view,
    box,
    text,
    room,
    sent,
    typed,
    told,
    placeOf,
    /** Where the box is when it cannot scroll lower. */
    most: () => cut(Infinity),
    /** Another device may give it another size. */
    fit,
    print: async (words: string) => {
      screen.read(new TextEncoder().encode(words));
      await frame();
    },
    /** The finger, or the wheel. */
    scroll: async (by: number) => {
      room.top += by;
      told();
      await frame();
    },
    roomFor: (rows: number) => {
      room.height = Math.ceil(EDGE.y + rows * view.grid.height);
    },
    answer: () => {
      const { columns, rows } = sent.findLast((one) => one["do"] === "size") as unknown as Size;
      return fit({ columns, rows });
    },
    older: () => document.querySelector<HTMLElement>(".older"),
    /** The first line in the box, as it is drawn. */
    firstLine: () => view.lines()[Math.round((view.hidden + EDGE.y) / view.grid.height)] ?? "",
    free: () => {
      view.free();
      screen.free();
    },
  };
}
export type Shown = Awaited<ReturnType<typeof openView>>;
