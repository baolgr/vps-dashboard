/** Draws a terminal, one line at a time, and only the lines that changed. */

import { boxes } from "./boxes";
import { STYLE, type Cell, type Colors, type Cursor, type Span, type Terminal } from "./engine";

export interface Look {
  size: number; // of the letters, in points
  colors: Colors;
}

export interface Grid {
  width: number; // of one letter, in points
  height: number;
}

export const FONT = '"JetBrains Mono", ui-monospace, Menlo, monospace';
export const css = (color: number) => "#" + color.toString(16).padStart(6, "0");

/** As WCAG measures it. */
function light(color: number): number {
  const part = (value: number) => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * part(color >> 16) + 0.7152 * part((color >> 8) & 255) + 0.0722 * part(color & 255);
}

/** A program chooses its colours for its own background: a letter that nobody could read becomes
 * black or white. */
function readable(fg: number, bg: number): number {
  const [a, b] = [light(fg) + 0.05, light(bg) + 0.05];
  if (Math.max(a, b) / Math.min(a, b) >= 3.5) return fg;
  return b > 0.23 ? 0x000000 : 0xffffff;
}

/** Pixels, or 64 MB. Safari on a phone refuses a canvas four times larger, and before 2024 it refused
 * any larger one: https://bugs.webkit.org/show_bug.cgi?id=271002 */
const MOST = 4096 * 4096;

/** Whole pixels of the screen, so that lines and boxes touch each other. */
export function gridOf(size: number): Grid {
  const ratio = devicePixelRatio;
  const whole = (value: number) => Math.round(value * ratio) / ratio;
  return { width: whole(size * 0.6), height: whole(size * 1.36) };
}

interface Line {
  cells: Cell[];
  selected: Span | null;
}

export class Painter {
  private readonly pen: CanvasRenderingContext2D | null;
  private at: Cursor | null = null;
  /** What is on the screen, and one more line when the page is between two. */
  readonly lines: Line[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly terminal: Terminal,
    readonly look: Look,
    readonly grid: Grid,
  ) {
    this.pen = canvas.getContext("2d", { alpha: true });
    this.fit();
  }

  /** As many lines as the terminal has, and one more. What was drawn is lost. */
  private fit() {
    const { canvas, pen, grid, terminal } = this;
    const [width, height] = [terminal.cols * grid.width, (terminal.rows + 1) * grid.height];
    // The terminal may have the size of a large window of another device.
    const ratio = Math.min(devicePixelRatio, Math.sqrt(MOST / (width * height)));
    this.size = `${terminal.cols} ${terminal.rows}`;
    canvas.width = Math.floor(width * ratio + 0.01);
    canvas.height = Math.floor(height * ratio + 0.01);
    canvas.style.width = `${canvas.width / ratio}px`;
    canvas.style.height = `${canvas.height / ratio}px`;
    pen?.scale(ratio, ratio);
    if (pen) pen.textBaseline = "alphabetic";
  }

  /** True when something has changed on the screen. */
  draw(isFocused: boolean): boolean {
    const { terminal, lines } = this;
    const { cols, rows } = terminal;
    if (`${cols} ${rows}` !== this.size) {
      this.fit();
      lines.length = 0;
    }
    const changed = new Set<number>();
    const old = this.at;
    this.at = terminal.draw((y, cells, selected) => {
      lines[y] = { cells, selected };
      changed.add(y);
    });
    // The line after the last one is only there when the user looks at older ones.
    const { total, above } = terminal.scroll;
    if (lines.length > rows && total - above <= rows) {
      this.pen?.clearRect(0, rows * this.grid.height, cols * this.grid.width, this.grid.height);
      lines.length = rows;
      changed.add(rows);
    }
    const isSame = !changed.size && old?.x === this.at?.x && old?.y === this.at?.y;
    if (isSame && old?.shape === this.at?.shape && isFocused === this.wasFocused) return false;
    this.wasFocused = isFocused;
    for (const place of [old, this.at]) if (place) changed.add(place.y);
    for (const y of changed) this.line(y);
    if (this.at) this.cursor(this.at, isFocused);
    return true;
  }
  private size = "";
  private wasFocused = false;

  /** The letters of a line, one for each place: a wide one takes two. */
  text(y: number): string[] {
    return (this.lines[y]?.cells ?? []).map(({ text }) => text || " ");
  }

  /** The same line, as it is copied. */
  words(y: number): string {
    const cells = this.lines[y]?.cells ?? [];
    const letters = cells.map(({ text }, x) => text || (cells[x - 1]?.wide ? "" : " "));
    return letters.join("").trimEnd();
  }

  private line(y: number) {
    const { pen, grid, look } = this;
    const { width, height } = grid;
    const line = this.lines[y];
    if (!line || !pen) return;
    const { cells, selected } = line;
    const top = y * height;
    pen.clearRect(0, top, cells.length * width, height);
    for (let from = 0; from < cells.length;) {
      const bg = cells[from]?.bg ?? null;
      let to = from + 1;
      while (to < cells.length && (cells[to]?.bg ?? null) === bg) to++;
      if (bg !== null) {
        pen.fillStyle = css(bg);
        pen.fillRect(from * width, top, (to - from) * width, height);
      }
      from = to;
    }
    if (selected) {
      pen.globalAlpha = 0.24;
      pen.fillStyle = css(look.colors.foreground);
      pen.fillRect(selected[0] * width, top, (selected[1] - selected[0] + 1) * width, height);
      pen.globalAlpha = 1;
    }
    cells.forEach((cell, x) => {
      const { fg, bg } = cell;
      this.letter(cell, x, top, css(bg === null ? fg : readable(fg, bg)));
    });
  }

  private letter({ text, wide, flags }: Cell, x: number, top: number, color: string) {
    const { pen, grid, look } = this;
    if (!pen || (!flags && (!text || text === " "))) return;
    const { size } = look;
    const { width, height } = grid;
    const left = x * width;
    const room = wide ? width * 2 : width;
    pen.globalAlpha = flags & STYLE.faint ? 0.6 : 1;
    pen.fillStyle = color;
    const isShown = text && text !== " " && !(flags & STYLE.invisible);
    if (isShown && !boxes(pen, text, left, top, width, height)) {
      const slant = flags & STYLE.italic ? "italic " : "";
      pen.font = `${slant}${flags & STYLE.bold ? 700 : 400} ${size}px ${FONT}`;
      pen.fillText(text, left, top + Math.round(height * 0.76), room * 1.3);
    }
    const thick = Math.max(1, Math.round(size / 13));
    if (flags & STYLE.underline) pen.fillRect(left, top + height - 2 * thick, room, thick);
    if (flags & STYLE.strike) pen.fillRect(left, top + Math.round(height / 2), room, thick);
    pen.globalAlpha = 1;
  }

  private cursor({ x, y, shape }: Cursor, isFocused: boolean) {
    const { pen, grid, look } = this;
    if (!pen) return;
    const { width, height } = grid;
    const [left, top] = [x * width, y * height];
    pen.fillStyle = pen.strokeStyle = css(look.colors.cursor);
    if (!isFocused || shape === "hollow") {
      pen.lineWidth = 1;
      pen.strokeRect(left + 0.5, top + 0.5, width - 1, height - 1);
    } else if (shape === "bar") pen.fillRect(left, top, 2, height);
    else if (shape === "underline") pen.fillRect(left, top + height - 2, width, 2);
    else {
      pen.fillRect(left, top, width, height);
      const cell = this.lines[y]?.cells[x];
      if (cell) this.letter(cell, x, top, css(look.colors.background));
    }
  }

  /** Safari keeps the memory of a canvas until its size is 0. */
  free() {
    this.canvas.width = this.canvas.height = 0;
  }
}
