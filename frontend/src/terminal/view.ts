/** Shows a terminal in the page: it draws, scrolls, and says where things are. No component is drawn
 * again while a program prints.
 *
 * The browser scrolls a tall empty box, with its own movement; the canvas stays in place and shows
 * the lines that go there. */

import { release } from "../app/glide";
import { isTouch } from "../app/keyboard";
import { linkAround } from "./ask";
import { colors, tidy } from "./desk";
import { MODE, type Place } from "./engine";
import { gridOf, Painter, type Grid } from "./paint";
import type { Screen, Shower, Size } from "./screen";

/** What the elements of the page are for. */
export interface Parts {
  /** Scrolls. */
  box: HTMLElement;
  /** As high as all the lines. */
  tall: HTMLElement;
  /** Stays in the box, with the canvas and the text in it. */
  still: HTMLElement;
  canvas: HTMLCanvasElement;
  /** The same letters, transparent: a finger selects them, and a screen reader reads them. */
  text: HTMLElement;
}

/** Around the letters, in points. */
export const EDGE = { x: 10, y: 6 };
/** For a program that has the whole window, the box only measures the movement. */
const ENDLESS = 60_000;
/** Milliseconds: a program that says "wait" and dies does not freeze the page. */
const HELD = 200;
/** After the last movement of the user. */
const REST = 200;
/** After which the server does not give the terminal the size of this box: another device has it. */
const GIVEN = 600;
const SETTLED = 160;
/** Lines under the cursor of a program that has the whole window, at its end. */
const UNDER = 5;

/** The one of a box, for what only knows the page. */
export const viewOf = new WeakMap<Element, View>();

export class View implements Shower {
  private painter: Painter;
  grid: Grid;
  private next = 0;
  /** The last line is followed. Less than half a line above it is not somewhere else. */
  private isAtEnd = true;
  /** The last time that the lines were placed: the height of the box and of a line, and where the box
   * was. When it is elsewhere, the user has moved it. */
  private room = 0;
  private unit = 1;
  private top = 0;
  private isEndless = false;
  /** A finger is there, or the user moves the box: the page does not move it, whatever comes. */
  private isHeld = false;
  private isMoving = false;
  /** Where the box was, for the programs that read the wheel. */
  private last = 0;
  private rest = 0;
  private above = 0;
  private heldAt = 0;
  private settled = 0;
  private given = 0;
  private wasFocused = false;
  /** Pixels of the canvas that are above the box; less than 0 when it is lower. */
  private offset = 0;
  /** Until then, the lines that the server will add are expected above the others. */
  private growsUntil = 0;
  /** Where the finger or the mouse is, for the wheel. */
  pointer: Place = { x: 0, y: 0 };

  constructor(
    readonly screen: Screen,
    private readonly parts: Parts,
    private size: number,
    private readonly isFocused: () => boolean,
  ) {
    this.grid = gridOf(size);
    this.painter = this.paint();
    viewOf.set(parts.box, this);
    document.addEventListener("selectionchange", this.chosen);
    screen.show(this);
    tidy();
  }

  private paint() {
    const { canvas, text } = this.parts;
    this.screen.terminal.paintWith(colors()); // the night may have come while it was not shown
    this.grid = gridOf(this.size);
    Object.assign(text.style, {
      fontSize: `${this.size}px`,
      lineHeight: `${this.grid.height}px`,
      letterSpacing: `${this.grid.width - this.size * 0.6}px`,
    });
    return new Painter(canvas, this.screen.terminal, { size: this.size, colors: colors() }, this.grid);
  }

  /** Other colours, or another size of text. */
  change(size: number) {
    this.size = size;
    const { terminal } = this.screen;
    this.painter = this.paint();
    terminal.touch();
    this.screen.resized();
    this.draw();
  }

  /** What fits in the box. */
  fits = (): Size => {
    const { clientWidth, clientHeight } = this.parts.box;
    return {
      columns: Math.max(2, Math.floor((clientWidth - 2 * EDGE.x) / this.grid.width)),
      rows: Math.max(2, Math.floor((clientHeight - EDGE.y) / this.grid.height)),
    };
  };
  /** The box has another size: its lines are at their place in the same picture. */
  resized() {
    if (!this.parts.box.clientWidth) return;
    this.screen.resized();
    if (!this.isSelecting()) this.place();
    this.draw();
  }
  /** The same, for a box that moves to its new size: older lines may come with it. */
  settle() {
    this.growsUntil = performance.now() + GIVEN;
    this.resized();
    clearTimeout(this.given);
    this.given = window.setTimeout(this.draw, GIVEN);
  }

  // Drawing

  draw = () => {
    if (!this.next) this.next = requestAnimationFrame(this.now);
  };

  private readonly now = () => {
    this.next = 0;
    if (this.screen.shower !== this) return;
    const { terminal } = this.screen;
    if (terminal.has(MODE.SYNCHRONIZED)) {
      this.heldAt ||= performance.now();
      if (performance.now() - this.heldAt < HELD) {
        this.draw();
        return;
      }
    } else this.heldAt = 0;
    if (!this.isSelecting()) {
      this.place();
      if (this.lacksLines && this.older?.first !== this.first) this.showOlder(0);
      const isChanged = this.painter.draw(this.isFocused());
      // `used` reads the lines that were drawn: once more, now that these ones are.
      if (isChanged && terminal.rows > this.fits().rows) this.draw();
      if (isChanged || this.wasFocused !== this.isFocused()) this.write();
      this.wasFocused = this.isFocused();
    }
    this.screen.tell();
  };

  /** The box, and the lines that it shows. */
  private place() {
    const { box, tall, canvas } = this.parts;
    const { terminal } = this.screen;
    const { total, above } = terminal.scroll;
    const { height } = this.grid;
    const { rows } = terminal;
    // Lines that the box has no room for, until the server takes them from the terminal: first the
    // empty ones at its end, then the oldest ones. A larger terminal of another device keeps them.
    const rooms = this.fits().rows;
    const over = Math.max(0, rows - rooms);
    // Its own lines above, or a program that reads the wheel.
    const isEndless = (terminal.isWhole && total <= rows) || terminal.hasMouse;
    if (isEndless !== this.isEndless) {
      this.isEndless = isEndless;
      box.classList.toggle("endless", isEndless);
      [this.isAtEnd, this.isMoving] = [true, false];
    }
    if (isEndless) {
      if (tall.style.height !== `${ENDLESS}px`) {
        tall.style.height = `${ENDLESS}px`;
        this.center();
      }
      terminal.scrollTo(null);
      this.isLast = true;
      this.above = total - rows;
      // It will draw its lines again, around the one of its cursor. A few under it stay with it: the
      // one of tmux, or the frame of a prompt.
      const under = rows - 1 - terminal.cursor.y;
      this.shift(canvas, (under > UNDER ? Math.max(0, over - under) : over) * height);
      if (!over) this.hideOlder();
      this.offerEnd(false);
      return;
    }
    const was = box.scrollTop; // the browser cuts it as soon as there is less to scroll
    const isResized = box.clientHeight !== this.room;
    // Who reads higher has the last line again when the box grows down to it, or when all the lines
    // fit in the box: it is followed from now on.
    if (this.isLowest) this.isAtEnd = true;
    const blank = over && this.isAtEnd ? Math.min(over, rows - this.used()) : 0;
    // The other way: the server will add older lines above these ones, which are at their place now.
    const isGrowing = performance.now() < this.growsUntil && terminal.cursor.y === rows - 1;
    const come = isGrowing ? Math.max(0, rooms - rows) : 0;
    this.room = box.clientHeight;
    const left = Math.max(0, this.room - EDGE.y - Math.min(rows + come, rooms) * height);
    const whole = `${EDGE.y + (total - blank) * height + left}px`;
    if (tall.style.height !== whole) tall.style.height = whole;
    const end = tall.offsetHeight - this.room;
    if (this.isAtEnd) {
      const isFree = !this.isHeld && !this.isMoving;
      if ((isFree || isResized) && Math.abs(box.scrollTop - end) > 0.5) box.scrollTop = end;
    } else {
      // Older lines were forgotten, or cut in two by a narrower box; or the letters have another
      // size: what is read stays in place.
      const moved = above < total - rows && !this.isLast ? above - this.above : 0;
      if (moved || height !== this.unit) box.scrollTop = (was / this.unit + moved) * height;
    }
    if (this.isLowest) this.isAtEnd = true; // there is less to scroll than before
    [this.top, this.unit] = [box.scrollTop, height];
    const top = Math.max(0, Math.min(this.top, end));
    // The browser only measures in whole points, and the lines of a phone have a third of one.
    const first = end - top < 1 ? Infinity : Math.floor(top / height + 0.001);
    const line = Math.min(first + come, total - rows);
    this.isLast = line >= total - rows;
    terminal.scrollTo(this.isLast ? null : line);
    this.above = Math.max(0, line);
    this.shift(canvas, top - this.above * height);
    if (!come && this.older?.isAwaited) this.hideOlder(); // they are there, or they do not come
    this.offerEnd(end - top > 3 * height);
  }
  /** The canvas shows the end of the terminal, where the programs write. */
  private isLast = true;

  private get isLowest() {
    const { box, tall } = this.parts;
    return box.scrollTop >= tall.offsetHeight - box.clientHeight - this.grid.height / 2;
  }

  /** Rows that hold something, from the first one to the last one, or to the cursor. */
  private used(): number {
    const { terminal } = this.screen;
    const { y } = terminal.cursor;
    let last = terminal.rows - 1;
    while (last > y && !this.painter.words(last)) last--;
    return last + 1;
  }

  // For the time of a movement

  /** The lines that the server will add at the top have their place, and are not there yet. */
  private get lacksLines(): boolean {
    return this.offset < -1;
  }

  /** The line at the top of the box, counted from the oldest one. */
  get first(): number {
    return this.above + this.offset / this.grid.height;
  }

  /** Draws again above the others the lines that the box had and has no more, `gone` of them, or those
   * that the server has not given back yet. */
  showOlder(gone: number) {
    this.hideOlder();
    const { height } = this.grid;
    const isAwaited = this.lacksLines;
    if ((gone < 0.5 && !isAwaited) || this.screen.shower !== this) return;
    // The first line of the canvas that is not above the box, and its place.
    const hidden = Math.max(0, Math.ceil((this.offset - EDGE.y) / height));
    const first = this.above + hidden;
    const end = EDGE.y + hidden * height - this.offset;
    const count = Math.min(first, Math.ceil(isAwaited ? -this.offset / height : gone + 1));
    if (count <= 0) return;
    const { terminal } = this.screen;
    const lines = document.createElement("div");
    lines.className = "older";
    lines.style.top = `${end - count * height}px`;
    lines.style.height = `${(isAwaited ? 0 : -end) + count * height}px`;
    // The engine only gives as many lines as the terminal has.
    for (let from = first - count; from < first; from += terminal.rows) {
      const page = document.createElement("div");
      const canvas = document.createElement("canvas");
      const top = Math.min(from, terminal.scroll.total - terminal.rows);
      terminal.scrollTo(top);
      terminal.touch();
      new Painter(canvas, terminal, this.painter.look, this.grid).draw(false);
      canvas.style.marginTop = `${(top - from) * height}px`;
      page.style.height = `${Math.min(terminal.rows, first - from) * height}px`;
      page.append(canvas);
      lines.append(page);
    }
    terminal.scrollTo(this.isLast ? null : this.above);
    terminal.touch();
    this.draw();
    this.parts.box.parentElement?.append(lines);
    this.older = { lines, isAwaited, first: this.first };
  }
  private older: { lines: HTMLElement; isAwaited: boolean; first: number } | null = null;

  private hideOlder() {
    if (this.older) release(this.older.lines);
    this.older = null;
  }
  /** The movement is over. Lines that the server has not given yet stay until it does. */
  arrived() {
    if (!this.older?.isAwaited) this.hideOlder();
  }

  /** The button that goes back to the last line. */
  private offerEnd(isFar: boolean) {
    this.parts.box.parentElement?.classList.toggle("far", isFar);
  }

  private shift(canvas: HTMLElement, by: number) {
    this.offset = by;
    const move = `translateY(${-by}px)`;
    if (canvas.style.transform === move) return;
    canvas.style.transform = this.parts.text.style.transform = move;
  }

  // Scrolling

  private center() {
    this.parts.box.scrollTop = this.last = Math.round(ENDLESS / 2);
  }

  scrolled = () => {
    const { box } = this.parts;
    if (!this.isEndless) {
      const { scrollTop } = box;
      // The keys have another height, and `place` has not seen it: the user has not left the last line.
      if (box.clientHeight === this.room) {
        if (scrollTop === this.top) return; // the page has moved it
        // Who goes down from the last line does not leave it, even when others come meanwhile.
        this.isAtEnd = this.isLowest || (this.isAtEnd && scrollTop > this.top);
        this.top = scrollTop;
        this.isMoving = true;
        this.restSoon();
        if (this.isSelecting()) getSelection()?.removeAllRanges();
      }
      this.draw();
      return;
    }
    this.restSoon();
    const { terminal } = this.screen;
    const step = this.grid.height * (terminal.hasMouse ? 3 : 1);
    const count = Math.trunc((box.scrollTop - this.last) / step);
    if (!count) return;
    this.last += count * step;
    this.wheel(count);
  };

  /** To a program that reads the wheel, or the arrows in its place. */
  private wheel(count: number) {
    const { terminal } = this.screen;
    const times = Math.min(Math.abs(count), 12);
    const isUp = count < 0;
    let bytes: Uint8Array;
    if (terminal.hasMouse) bytes = this.mouse("press", isUp ? "up" : "down", this.pointer, 0);
    else if (terminal.has(MODE.ARROWS_FOR_WHEEL)) {
      bytes = terminal.key({ action: "press", key: isUp ? 78 : 75, mods: 0, text: "" });
    } else return;
    for (let i = 0; i < times; i++) this.screen.type(bytes);
  }

  /** Back to the last line, or to the middle, once the movement is over and no finger is there: it
   * would stop it. */
  private restSoon() {
    clearTimeout(this.rest);
    this.rest = window.setTimeout(() => {
      if (this.isHeld) return;
      this.isMoving = false;
      if (this.isEndless) this.center();
      else this.draw();
    }, REST);
  }
  hold(isHeld: boolean) {
    this.isHeld = isHeld;
    if (isHeld) return;
    this.draw();
    this.restSoon();
  }

  toEnd() {
    [this.isAtEnd, this.isMoving] = [true, false];
    this.draw();
  }
  get box() {
    return this.parts.box;
  }
  /** Pixels of the first line that are above the box. */
  get hidden() {
    return this.offset - EDGE.y;
  }

  // Places

  /** From the corner of the first line that is drawn. */
  at({ clientX, clientY }: { clientX: number; clientY: number }): Place {
    const { left, top } = this.parts.still.getBoundingClientRect();
    return { x: clientX - left - EDGE.x, y: clientY - top - EDGE.y + this.offset };
  }

  letterAt({ x, y }: Place): Place {
    return { x: Math.floor(x / this.grid.width), y: Math.floor(y / this.grid.height) };
  }

  /** The line of a place, counted from the first one that is known. */
  lineAt(place: Place): number {
    const { y } = this.letterAt(place);
    const { terminal } = this.screen;
    return terminal.scroll.above + Math.max(0, Math.min(y, terminal.rows));
  }

  /** Where a line starts, from the top of the box. */
  topOf(line: number): number {
    const { above } = this.screen.terminal.scroll;
    return EDGE.y + (line - above) * this.grid.height - this.offset;
  }

  /** The user has selected something, with the mouse. */
  hasChosen = false;
  choose(how: "press" | "drag" | "release" | "all" | null, { x, y }: Place = { x: 0, y: 0 }) {
    const { terminal } = this.screen;
    const { width, height } = this.grid;
    const ratio = devicePixelRatio;
    if (how === null) terminal.selectNothing();
    else if (how === "all") terminal.selectAll();
    else {
      const place = { x: Math.max(0, x * ratio), y: y * ratio };
      terminal.select(how, place, Math.round(width * ratio), Math.round(height * ratio));
    }
    this.hasChosen = how === "drag" || (how !== null && terminal.selected() !== "");
    this.draw();
  }

  mouse(
    action: "press" | "release" | "motion",
    button: Parameters<Screen["terminal"]["move"]>[1],
    { x, y }: Place,
    mods: number,
  ): Uint8Array {
    const ratio = devicePixelRatio;
    const { width, height } = this.grid;
    const letter = { x: Math.round(width * ratio), y: Math.round(height * ratio) };
    const place = { x: Math.max(0, x * ratio), y: Math.max(0, y * ratio) };
    return this.screen.terminal.move(action, button, place, mods, letter);
  }

  /** The address under a place: the one of the program, or one that is written. */
  linkAt(place: Place): string | null {
    const { x, y } = this.letterAt(place);
    const { terminal } = this.screen;
    if (x < 0 || y < 0 || x >= terminal.cols) return null;
    const known = terminal.linkAt(x, y);
    if (known) return /^https?:/.test(known) ? known : null;
    const { above } = terminal.scroll;
    let first = y;
    while (first > 0 && y - first < 8 && terminal.wraps(above + first - 1)) first--;
    let last = y;
    while (last < terminal.rows && last - y < 8 && terminal.wraps(above + last)) last++;
    const lines: string[] = [];
    for (let i = first; i <= last; i++) lines.push(...this.painter.text(i));
    return linkAround(lines.join(""), (y - first) * terminal.cols + x);
  }

  /** The lines of the screen, as text. */
  lines(): string[] {
    const { rows } = this.screen.terminal;
    return Array.from({ length: rows }, (_, y) => this.painter.text(y).join("").trimEnd());
  }

  // The text over the letters

  private isSelecting(): boolean {
    if (!isTouch()) return false;
    const chosen = getSelection();
    const { text } = this.parts;
    return !!chosen && !chosen.isCollapsed && text.contains(chosen.anchorNode);
  }

  /** Nothing is drawn under what a finger selects: what has come meanwhile is, once it is over. */
  private readonly chosen = () => {
    if (getSelection()?.isCollapsed !== false) this.draw();
  };

  private write() {
    clearTimeout(this.settled);
    this.settled = window.setTimeout(this.writeNow, SETTLED);
  }

  /** Not at each picture: only once the screen is quiet, or when a finger arrives. */
  readonly writeNow = () => {
    clearTimeout(this.settled);
    if (this.isSelecting() || this.screen.shower !== this) return;
    const { text } = this.parts;
    const { terminal } = this.screen;
    const { above } = terminal.scroll;
    const count = terminal.rows + 1;
    // The page would not hear the end of a touch on an element that is not there any more.
    while (!this.isHeld && text.childElementCount > count) text.lastElementChild?.remove();
    while (text.childElementCount < count) text.append(document.createElement("div"));
    [...text.children].forEach((line, y) => {
      const words = this.painter.words(y);
      if (line.textContent !== words) line.textContent = words;
      const wraps = String(terminal.wraps(above + y));
      if (line.getAttribute("data-wraps") !== wraps) line.setAttribute("data-wraps", wraps);
    });
  };

  free() {
    document.removeEventListener("selectionchange", this.chosen);
    cancelAnimationFrame(this.next);
    this.hideOlder();
    clearTimeout(this.given);
    clearTimeout(this.settled);
    clearTimeout(this.rest);
    this.screen.hide(this);
    this.painter.free();
  }
}

/** A selection of the finger: the lines that the window has cut are joined again. */
export function joined(selection: Selection, text: HTMLElement): string {
  const range = selection.getRangeAt(0);
  let whole = "";
  for (const line of text.children) {
    if (!range.intersectsNode(line)) continue;
    const part = document.createRange();
    part.selectNodeContents(line);
    if (line.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
    if (line.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
    whole += part.toString();
    if (line.getAttribute("data-wraps") !== "true") whole += "\n";
  }
  return whole.replace(/\n$/, "");
}
