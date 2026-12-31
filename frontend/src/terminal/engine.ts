/** The terminal of Ghostty, compiled for the web: https://libghostty.tip.ghostty.org
 *
 * It reads what a program writes and keeps the screen. It draws nothing: see `paint.ts`. One copy
 * serves all the terminals of the page. The numbers below come from `ghostty_type_json()`, and a
 * test compares them. */

import file from "./ghostty-vt.wasm?url";

type Call = (...values: (number | bigint)[]) => number;
/** The functions of the engine that are used here. */
type Name =
  | "ghostty_formatter_format_alloc"
  | "ghostty_formatter_free"
  | "ghostty_formatter_set"
  | "ghostty_formatter_terminal_new"
  | "ghostty_free"
  | "ghostty_grid_ref_cell"
  | "ghostty_grid_ref_hyperlink_uri"
  | "ghostty_grid_ref_row"
  | "ghostty_key_encoder_encode"
  | "ghostty_key_encoder_new"
  | "ghostty_key_encoder_set_from_terminal"
  | "ghostty_key_event_new"
  | "ghostty_key_event_set_action"
  | "ghostty_key_event_set_consumed_mods"
  | "ghostty_key_event_set_key"
  | "ghostty_key_event_set_mods"
  | "ghostty_key_event_set_unshifted_codepoint"
  | "ghostty_key_event_set_utf8"
  | "ghostty_mouse_encoder_encode"
  | "ghostty_mouse_encoder_new"
  | "ghostty_mouse_encoder_set"
  | "ghostty_mouse_encoder_set_from_terminal"
  | "ghostty_mouse_event_clear_button"
  | "ghostty_mouse_event_new"
  | "ghostty_mouse_event_set_action"
  | "ghostty_mouse_event_set_button"
  | "ghostty_mouse_event_set_mods"
  | "ghostty_mouse_event_set_position"
  | "ghostty_paste_encode"
  | "ghostty_render_state_clean"
  | "ghostty_render_state_free"
  | "ghostty_render_state_get"
  | "ghostty_render_state_new"
  | "ghostty_render_state_row_cells_free"
  | "ghostty_render_state_row_cells_get"
  | "ghostty_render_state_row_cells_new"
  | "ghostty_render_state_row_cells_select"
  | "ghostty_render_state_row_get"
  | "ghostty_render_state_row_iterator_free"
  | "ghostty_render_state_row_iterator_new"
  | "ghostty_render_state_row_iterator_next_dirty"
  | "ghostty_render_state_set"
  | "ghostty_render_state_update"
  | "ghostty_row_get"
  | "ghostty_selection_gesture_event"
  | "ghostty_selection_gesture_event_free"
  | "ghostty_selection_gesture_event_new"
  | "ghostty_selection_gesture_event_set"
  | "ghostty_selection_gesture_free"
  | "ghostty_selection_gesture_new"
  | "ghostty_terminal_free"
  | "ghostty_terminal_get"
  | "ghostty_terminal_grid_ref"
  | "ghostty_terminal_new"
  | "ghostty_terminal_reset"
  | "ghostty_terminal_resize"
  | "ghostty_terminal_scroll_viewport"
  | "ghostty_terminal_select_all"
  | "ghostty_terminal_set"
  | "ghostty_terminal_vt_write"
  | "ghostty_type_json"
  | "ghostty_wasm_alloc"
  | "ghostty_wasm_alloc_opaque"
  | "ghostty_wasm_free"
  | "ghostty_wasm_free_opaque"
  | "ghostty_wasm_take_opaque";
type Exports = Record<Name, Call> & {
  memory: WebAssembly.Memory;
  __indirect_function_table: WebAssembly.Table;
};

export const NUMBERS = {
  GhosttyTerminalOption: {
    USERDATA: 1,
    WRITE_PTY: 2,
    BELL: 3,
    COLOR_FOREGROUND: 12,
    COLOR_BACKGROUND: 13,
    COLOR_CURSOR: 14,
    COLOR_PALETTE: 15,
    SELECTION: 22,
    CLIPBOARD_WRITE: 27,
    SCROLLBACK_MAX_BYTES: 28,
    SCROLLBACK_MAX_LINES: 29,
  },
  GhosttyTerminalData: {
    CURSOR_X: 3,
    CURSOR_Y: 4,
    ACTIVE_SCREEN: 6,
    SCROLLBAR: 9,
    MOUSE_TRACKING: 11,
    SELECTION: 31,
    MODE: 37,
  },
  GhosttyRenderStateData: { ROW_ITERATOR: 4, CURSOR: 18, COLORS: 19 },
  GhosttyRenderStateOption: { DIRTY: 1, OVERSCAN: 2 },
  GhosttyRenderStateDirty: { FULL: 2 },
  GhosttyRenderStateRowData: { CELLS: 3, SELECTION: 4, CELLS_RAW: 5, VIEWPORT_Y: 6 },
  GhosttyRenderStateRowCellsData: { STYLE: 2, GRAPHEMES_BUF: 4 },
  GhosttyRowData: { WRAP: 1, SEMANTIC_PROMPT: 6 },
  GhosttyRowSemanticPrompt: { PROMPT: 1, PROMPT_CONTINUATION: 2 },
  GhosttyCellSemanticContent: { INPUT: 1 },
  GhosttyFormatterOption: { UNWRAP: 2, TRIM: 3, SELECTION: 4 },
  GhosttySelectionGestureEventOption: {
    REF: 1,
    POSITION: 2,
    REPEAT_DISTANCE: 3,
    TIME_NS: 4,
    REPEAT_INTERVAL_NS: 5,
    GEOMETRY: 9,
  },
  GhosttySelectionGestureEventType: { PRESS: 0, RELEASE: 1, DRAG: 2 },
  GhosttyMouseEncoderOption: { SIZE: 3, ANY_BUTTON_PRESSED: 4 },
  GhosttyPointTag: { ACTIVE: 0, VIEWPORT: 1, SCREEN: 2 },
  GhosttyTerminalScrollViewportTag: { BOTTOM: 1, ROW: 3 },
};
const OPTION = NUMBERS.GhosttyTerminalOption;
const DATA = NUMBERS.GhosttyTerminalData;
const FRAME = NUMBERS.GhosttyRenderStateData;
const ROW = NUMBERS.GhosttyRenderStateRowData;
const CELL = NUMBERS.GhosttyRenderStateRowCellsData;
const ROW_DATA = NUMBERS.GhosttyRowData;
const PROMPT = NUMBERS.GhosttyRowSemanticPrompt;
const FORMAT = NUMBERS.GhosttyFormatterOption;
const GESTURE = NUMBERS.GhosttySelectionGestureEventOption;
const EVENT = NUMBERS.GhosttySelectionGestureEventType;
const MOUSE = NUMBERS.GhosttyMouseEncoderOption;
const POINT = NUMBERS.GhosttyPointTag;
const SCROLL = NUMBERS.GhosttyTerminalScrollViewportTag;
const { INPUT } = NUMBERS.GhosttyCellSemanticContent;

/** https://invisible-island.net/xterm/ctlseqs/ctlseqs.html */
export const MODE = {
  ARROWS_FOR_WHEEL: 1007,
  FOCUS: 1004,
  PASTE: 2004,
  SYNCHRONIZED: 2026,
} as const;

export const STYLE = {
  bold: 1,
  italic: 2,
  faint: 4,
  inverse: 16,
  invisible: 32,
  strike: 64,
  underline: 7 << 8,
};
export type Shape = "bar" | "block" | "underline" | "hollow";
const SHAPES: Shape[] = ["bar", "block", "underline", "hollow"];

export type Rgb = number; // 0xrrggbb
export interface Colors {
  background: Rgb;
  foreground: Rgb;
  cursor: Rgb;
  palette: Rgb[]; // the first 16, the others are the usual ones
}

export interface Cell {
  text: string; // empty: nothing to draw
  wide: boolean;
  fg: Rgb;
  bg: Rgb | null; // null: the colour of the window
  flags: number;
}
export interface Cursor {
  x: number;
  y: number;
  shape: Shape;
}
export type Span = [from: number, to: number];

/** A command that has run. Its lines are counted from the very first one that is still known. */
export interface Command {
  text: string;
  first: number; // the line of its prompt
  /** What it has printed. Nothing when `to` comes first. */
  from: number;
  to: number;
}
/** Lines read at most, up or down, to find a prompt. */
const FAR = 20_000;

/** What the engine says while it reads. */
export interface Hears {
  /** To a program that asks for its size, its colours… */
  answer: (bytes: Uint8Array) => void;
  bell: () => void;
  copy: (text: string) => void;
}

export interface Press {
  action: "release" | "press" | "repeat";
  key: number;
  mods: number;
  /** What it writes, when it writes something. */
  text: string;
}
const ACTIONS = { release: 0, press: 1, repeat: 2 };
export const MODS = { shift: 1, ctrl: 2, alt: 4, meta: 8 };

export type Button = "left" | "right" | "middle" | "up" | "down";
const BUTTONS: Record<Button, number> = { left: 1, right: 2, middle: 3, up: 4, down: 5 };
/** In pixels of the screen: the size of a letter is a whole number of them. */
export interface Place {
  x: number;
  y: number;
}

/** The engine calls the page through its table of functions, where Safari only accepts functions
 * that come out of a module. This one takes three in, gives them back, and has no code. */
const HANDS = [
  [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
  [0x01, 0x13, 0x03], // three types: what each function takes
  [0x60, 0x04, 0x7f, 0x7f, 0x7f, 0x7f, 0x00, 0x60, 0x02, 0x7f, 0x7f, 0x00],
  [0x60, 0x03, 0x7f, 0x7f, 0x7f, 0x00],
  [0x02, 0x13, 0x03, 0x01, 0x70, 0x01, 0x61, 0x00, 0x00], // in: p.a, p.b, p.c
  [0x01, 0x70, 0x01, 0x62, 0x00, 0x01, 0x01, 0x70, 0x01, 0x63, 0x00, 0x02],
  [0x07, 0x0d, 0x03, 0x01, 0x61, 0x00, 0x00, 0x01, 0x62, 0x00, 0x01, 0x01, 0x63, 0x00, 0x02],
].flat();

export interface Engine {
  x: Exports;
  /** Places in its table. */
  answer: number;
  bell: number;
  copy: number;
  /** One of each is enough for the page. */
  keys: number;
  press: number;
  mouse: number;
  move: number;
}
const listening = new Map<number, Hears>();

let ready: Promise<Engine> | null = null;
export function load(): Promise<Engine> {
  ready ??= start(fetch(file)).catch((problem: unknown) => {
    ready = null; // the network may come back
    throw problem;
  });
  return ready;
}

export async function start(source: Response | Promise<Response>): Promise<Engine> {
  const { instance } = await WebAssembly.instantiateStreaming(source);
  const x = instance.exports as unknown as Exports;
  const hands = await WebAssembly.instantiate(new Uint8Array(HANDS), {
    p: {
      a: (_: number, who: number, at: number, length: number) => {
        listening.get(who)?.answer(new Uint8Array(x.memory.buffer, at, length).slice());
      },
      b: (_: number, who: number) => listening.get(who)?.bell(),
      c: (_: number, who: number, write: number) => {
        takeCopy(x, who, write);
      },
    },
  });
  const table = x.__indirect_function_table;
  const first = table.grow(3);
  ["a", "b", "c"].forEach((name, i) => {
    table.set(first + i, hands.instance.exports[name]);
  });
  const slot = x.ghostty_wasm_alloc_opaque();
  const make = (name: Name) => {
    x[name](0, slot);
    return x.ghostty_wasm_take_opaque(slot);
  };
  const engine = {
    x,
    answer: first,
    bell: first + 1,
    copy: first + 2,
    keys: make("ghostty_key_encoder_new"),
    press: make("ghostty_key_event_new"),
    mouse: make("ghostty_mouse_encoder_new"),
    move: make("ghostty_mouse_event_new"),
  };
  x.ghostty_wasm_free_opaque(slot);
  return engine;
}

/** A program puts a text in the clipboard. It is told that this is done: nobody can be sure. */
function takeCopy(x: Exports, who: number, write: number) {
  let view = new DataView(x.memory.buffer);
  const [contents, count] = [view.getUint32(write + 4, true), view.getUint32(write + 8, true)];
  if (count) {
    const [at, length] = [
      view.getUint32(contents + 8, true),
      view.getUint32(contents + 12, true),
    ];
    listening.get(who)?.copy(decoder.decode(new Uint8Array(x.memory.buffer, at, length)));
  }
  const reply = x.ghostty_wasm_alloc(12);
  view = new DataView(x.memory.buffer);
  view.setUint32(reply, 12, true);
  view.setInt32(reply + 4, 0, true);
  view.setUint32(reply + 8, 0, true);
  const answer = x.__indirect_function_table.get(view.getUint32(write + 28, true)) as Call;
  answer(write, reply);
  x.ghostty_wasm_free(reply, 12);
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Memory of the engine that belongs to one terminal, for the small structures. */
const ROOM = 2048;
const [POINT_AT, REF_AT, SPAN_AT, OUT_AT] = [1100, 1130, 1150, 1180].map((at) => (at + 7) & ~7) as [
  number,
  number,
  number,
  number,
];

export class Terminal {
  private readonly x: Exports;
  private readonly handle: number;
  private readonly frame: number;
  private readonly rowsOf: number;
  private readonly cellsOf: number;
  private readonly slot: number;
  private readonly room: number;
  private gesture: { handle: number; press: number; drag: number; release: number } | null = null;

  constructor(
    private readonly engine: Engine,
    public cols: number,
    public rows: number,
    colors: Colors,
    kept: number,
    hears: Hears,
  ) {
    const { x } = engine;
    this.x = x;
    this.slot = x.ghostty_wasm_alloc_opaque();
    this.room = x.ghostty_wasm_alloc(ROOM);
    this.handle = this.made(x.ghostty_terminal_new(0, this.slot, cols, rows));
    this.frame = this.made(x.ghostty_render_state_new(0, this.slot));
    this.rowsOf = this.made(x.ghostty_render_state_row_iterator_new(0, this.slot));
    this.cellsOf = this.made(x.ghostty_render_state_row_cells_new(0, this.slot));
    listening.set(this.handle, hears);
    x.ghostty_terminal_set(this.handle, OPTION.USERDATA, this.handle);
    x.ghostty_terminal_set(this.handle, OPTION.WRITE_PTY, engine.answer);
    x.ghostty_terminal_set(this.handle, OPTION.BELL, engine.bell);
    x.ghostty_terminal_set(this.handle, OPTION.CLIPBOARD_WRITE, engine.copy);
    this.u32(0, kept);
    x.ghostty_terminal_set(this.handle, OPTION.SCROLLBACK_MAX_LINES, this.room);
    // Its own limit is about 400 lines. A letter takes 8 bytes: this is room for 200 columns.
    this.u32(0, kept * 1600);
    x.ghostty_terminal_set(this.handle, OPTION.SCROLLBACK_MAX_BYTES, this.room);
    // One line below the screen, for the page that scrolls by less than a line.
    this.view().setUint32(this.room, 1 << 16, true);
    x.ghostty_render_state_set(
      this.frame,
      NUMBERS.GhosttyRenderStateOption.OVERSCAN,
      this.room,
    );
    this.paintWith(colors);
  }

  private made(result: number): number {
    if (result !== 0) throw new Error(`the terminal cannot start (${result})`);
    return this.x.ghostty_wasm_take_opaque(this.slot);
  }

  /** Never kept: the memory moves when it grows. */
  private view = () => new DataView(this.x.memory.buffer);
  private u32(at: number, value: number) {
    this.view().setUint32(this.room + at, value, true);
  }

  paintWith({ background, foreground, cursor, palette }: Colors) {
    const set = (option: number, colors: Rgb[]) => {
      const view = this.view();
      colors.forEach((color, i) => {
        view.setUint8(this.room + i * 3, color >> 16);
        view.setUint8(this.room + i * 3 + 1, (color >> 8) & 255);
        view.setUint8(this.room + i * 3 + 2, color & 255);
      });
      this.x.ghostty_terminal_set(this.handle, option, this.room);
    };
    set(OPTION.COLOR_BACKGROUND, [background]);
    set(OPTION.COLOR_FOREGROUND, [foreground]);
    set(OPTION.COLOR_CURSOR, [cursor]);
    set(OPTION.COLOR_PALETTE, [...palette, ...CUBE]);
  }

  write(bytes: Uint8Array) {
    if (!bytes.length) return;
    const at = this.x.ghostty_wasm_alloc(bytes.length);
    new Uint8Array(this.x.memory.buffer).set(bytes, at);
    this.x.ghostty_terminal_vt_write(this.handle, at, bytes.length);
    this.x.ghostty_wasm_free(at, bytes.length);
  }

  reset() {
    this.x.ghostty_terminal_reset(this.handle);
  }

  resize(cols: number, rows: number, width: number, height: number) {
    this.cols = cols;
    this.rows = rows;
    this.x.ghostty_terminal_resize(this.handle, cols, rows, width, height);
  }

  // What it knows

  private get(what: number): DataView {
    this.x.ghostty_terminal_get(this.handle, what, this.room);
    return this.view();
  }

  /** A program that has the whole screen: vim, htop, tmux. */
  get isWhole() {
    return this.get(DATA.ACTIVE_SCREEN).getUint32(this.room, true) === 1;
  }
  /** The program wants to know about the mouse. */
  get hasMouse() {
    return this.get(DATA.MOUSE_TRACKING).getUint8(this.room) === 1;
  }
  has(mode: (typeof MODE)[keyof typeof MODE]): boolean {
    this.view().setUint16(this.room, mode, true);
    return this.get(DATA.MODE).getUint8(this.room + 2) === 1;
  }
  /** Lines: all of them, and those above the screen as it is shown. */
  get scroll(): { total: number; above: number } {
    const view = this.get(DATA.SCROLLBAR);
    return {
      total: view.getUint32(this.room, true),
      above: view.getUint32(this.room + 8, true),
    };
  }
  /** On the screen as the program sees it. */
  get cursor(): { x: number; y: number } {
    const x = this.get(DATA.CURSOR_X).getUint16(this.room, true);
    return { x, y: this.get(DATA.CURSOR_Y).getUint16(this.room, true) };
  }

  /** `null`: the end, where the programs write. */
  scrollTo(line: number | null) {
    const view = this.view();
    view.setUint32(this.room, line === null ? SCROLL.BOTTOM : SCROLL.ROW, true);
    view.setUint32(this.room + 8, line ?? 0, true);
    this.x.ghostty_terminal_scroll_viewport(this.handle, this.room);
  }

  // Drawing

  /** What draws it has nothing any more: all the lines will be given again. */
  touch() {
    const { GhosttyRenderStateOption: option, GhosttyRenderStateDirty: dirty } = NUMBERS;
    this.u32(0, dirty.FULL);
    this.x.ghostty_render_state_set(this.frame, option.DIRTY, this.room);
  }

  /** Gives the lines that changed since the last call, and where the cursor is. */
  draw(line: (y: number, cells: Cell[], selected: Span | null) => void): Cursor | null {
    const { x, frame, rowsOf, cellsOf, slot, room } = this;
    x.ghostty_render_state_update(frame, this.handle);
    let view = this.view();
    view.setUint32(room, 784, true);
    x.ghostty_render_state_get(frame, FRAME.COLORS, room);
    const colorAt = (at: number) =>
      (view.getUint8(at) << 16) | (view.getUint8(at + 1) << 8) | view.getUint8(at + 2);
    const background = colorAt(room + 4);
    const foreground = colorAt(room + 7);
    const palette = Array.from({ length: 256 }, (_, i) => colorAt(room + 14 + i * 3));
    const styleAt = (at: number) => {
      const read = (from: number) => {
        const tag = view.getUint8(from);
        if (tag === 1) return palette[view.getUint8(from + 1)] ?? null;
        return tag === 2 ? colorAt(from + 1) : null;
      };
      return { fg: read(at), bg: read(at + 4), flags: view.getUint16(at + 12, true) };
    };

    view.setUint32(slot, rowsOf, true);
    x.ghostty_render_state_get(frame, FRAME.ROW_ITERATOR, slot);
    while (x.ghostty_render_state_row_iterator_next_dirty(rowsOf, room)) {
      view = this.view();
      view.setUint32(slot, cellsOf, true);
      x.ghostty_render_state_row_get(rowsOf, ROW.VIEWPORT_Y, room);
      const y = view.getInt32(room, true);
      x.ghostty_render_state_row_get(rowsOf, ROW.CELLS, slot);
      x.ghostty_render_state_row_get(rowsOf, ROW.CELLS_RAW, room);
      view = this.view();
      const [raw, length] = [view.getUint32(room, true), view.getUint32(room + 4, true)];
      view.setUint32(room, 8, true);
      const chosen = x.ghostty_render_state_row_get(rowsOf, ROW.SELECTION, room) === 0;
      const selected: Span | null = chosen
        ? [view.getUint16(room + 4, true), view.getUint16(room + 6, true)]
        : null;
      const styles = new Map<number, ReturnType<typeof styleAt>>();
      const cells: Cell[] = [];
      for (let i = 0; i < length; i++) {
        const low = view.getUint32(raw + i * 8, true);
        const high = view.getUint32(raw + i * 8 + 4, true);
        const tag = low & 3;
        const id = (low >>> 26) | ((high & 0x3ff) << 6);
        const wide = (high >>> 10) & 3;
        let style = styles.get(id);
        if (!style) {
          style = { fg: null, bg: null, flags: 0 };
          if (id) {
            x.ghostty_render_state_row_cells_select(cellsOf, i);
            x.ghostty_render_state_row_cells_get(cellsOf, CELL.STYLE, room);
            style = styleAt(room);
          }
          styles.set(id, style);
        }
        let { bg } = style;
        let text = "";
        const content = (low >>> 2) & 0xffffff;
        if (tag === 2) bg = palette[content & 255] ?? null;
        else if (tag === 3) {
          bg = ((content & 255) << 16) | (content & 0xff00) | (content >>> 16);
        } else if (content && wide !== 2) {
          text = tag === 1 ? this.grapheme(i) : String.fromCodePoint(content & 0x1fffff);
          view = this.view();
        }
        let fg = style.fg ?? foreground;
        if (style.flags & STYLE.inverse) [fg, bg] = [bg ?? background, fg];
        cells.push({ text, wide: wide === 1, fg, bg, flags: style.flags });
      }
      line(y, cells, selected);
    }
    view = this.view();
    view.setUint32(room, 20, true);
    x.ghostty_render_state_get(frame, FRAME.CURSOR, room);
    const [isInside, isShown] = [view.getUint8(room + 4), view.getUint8(room + 11)];
    const shape = SHAPES[view.getInt32(room + 16, true)] ?? "block";
    let cursor: Cursor = { x: view.getUint16(room + 6, true), y: view.getUint16(room + 8, true), shape };
    x.ghostty_render_state_clean(frame);
    if (!isShown) return null;
    if (!isInside) {
      // It may be on the line below the screen, which is drawn too.
      const { total, above } = this.scroll;
      cursor = { x: this.cursor.x, y: total - this.rows + this.cursor.y - above, shape };
    }
    return cursor.y <= this.rows ? cursor : null;
  }

  /** A letter made of several characters, such as an emoji with a colour of skin. */
  private grapheme(column: number): string {
    const { x, cellsOf, room } = this;
    x.ghostty_render_state_row_cells_select(cellsOf, column);
    let view = this.view();
    view.setUint32(room, room + 16, true);
    view.setUint32(room + 4, 16, true);
    x.ghostty_render_state_row_cells_get(cellsOf, CELL.GRAPHEMES_BUF, room);
    view = this.view();
    const length = Math.min(16, view.getUint32(room + 8, true));
    const points = Array.from({ length }, (_, i) => view.getUint32(room + 16 + i * 4, true));
    return String.fromCodePoint(...points);
  }

  // The text

  /** Where a letter is, for the engine. It is only true until the next thing it reads. */
  private find(from: number, x: number, y: number, at = REF_AT): boolean {
    const view = this.view();
    view.setUint32(this.room + POINT_AT, from, true);
    view.setUint16(this.room + POINT_AT + 8, Math.max(0, Math.min(x, this.cols - 1)), true);
    view.setUint32(this.room + POINT_AT + 12, Math.max(0, y), true);
    const { ghostty_terminal_grid_ref: find } = this.x;
    return find(this.handle, this.room + POINT_AT, this.room + at) === 0;
  }

  private row(line: number, what: number): number {
    if (line < 0 || !this.find(POINT.SCREEN, 0, line)) return -1;
    this.x.ghostty_grid_ref_row(this.room + REF_AT, this.room + OUT_AT);
    const row = this.view().getBigUint64(this.room + OUT_AT, true);
    this.u32(OUT_AT, 0);
    this.x.ghostty_row_get(row, what, this.room + OUT_AT);
    return this.view().getUint32(this.room + OUT_AT, true);
  }
  /** The line goes on in the next one: the window is not wide enough. */
  wraps = (line: number) => (this.row(line, ROW_DATA.WRAP) & 1) === 1;

  /** From one letter to another one, both included. */
  between(from: Place, to: Place): string {
    if (!this.find(POINT.SCREEN, from.x, from.y, SPAN_AT)) return "";
    if (!this.find(POINT.SCREEN, to.x, to.y, SPAN_AT + 8)) return "";
    this.view().setUint8(this.room + SPAN_AT + 16, 0);
    return this.format();
  }

  /** The text of the selection of `SPAN_AT`. */
  private format(): string {
    const { x, room, slot } = this;
    const formatter = this.made(x.ghostty_formatter_terminal_new(0, slot, this.handle));
    this.view().setUint8(room, 1);
    x.ghostty_formatter_set(formatter, FORMAT.UNWRAP, room);
    x.ghostty_formatter_set(formatter, FORMAT.TRIM, room);
    x.ghostty_formatter_set(formatter, FORMAT.SELECTION, room + SPAN_AT);
    let text = "";
    if (x.ghostty_formatter_format_alloc(formatter, 0, room, room + 4) === 0) {
      const view = this.view();
      const [at, length] = [view.getUint32(room, true), view.getUint32(room + 4, true)];
      text = decoder.decode(new Uint8Array(x.memory.buffer, at, length));
      x.ghostty_free(0, at, length);
    }
    x.ghostty_formatter_free(formatter);
    return text;
  }

  /** What is written before the cursor, even on several lines of the window. */
  lineBeforeCursor(): string {
    const { x, y } = this.cursor;
    const last = this.scroll.total - this.rows + y;
    let first = last;
    while (first > last - 50 && this.wraps(first - 1)) first--;
    if (x === 0 && first === last) return "";
    return this.between({ x: 0, y: first }, { x: x - 1, y: last });
  }

  /** The text of the screen, where the programs write. */
  linesOfScreen(): string[] {
    const first = this.scroll.total - this.rows;
    const last = { x: this.cols - 1, y: first + this.rows - 1 };
    return this.between({ x: 0, y: first }, last).split("\n");
  }

  /** The formatter forgets the spaces at the end. */
  isAfterSpace(): boolean {
    const { x, y } = this.cursor;
    const line = this.scroll.total - this.rows + y;
    return x > 0 && this.between({ x: x - 1, y: line }, { x: x - 1, y: line }).trim() === "";
  }

  /** What is typed at the prompt and not sent yet. `null`: this shell has no marks. */
  beingTyped(): string | null {
    const last = this.scroll.total - this.rows + this.cursor.y;
    let first = last;
    while (this.row(first, ROW_DATA.SEMANTIC_PROMPT) !== PROMPT.PROMPT) {
      if (first <= 0 || last - first > 50) return null;
      first--;
    }
    return this.typedOn(first, last);
  }

  /** The command of a line, thanks to the marks that the shell puts around each one. */
  commandAt(line: number): Command | null {
    let first = line;
    while (this.row(first, ROW_DATA.SEMANTIC_PROMPT) !== PROMPT.PROMPT) {
      if (first <= 0 || line - first > FAR) return null;
      first--;
    }
    const { total } = this.scroll;
    const texts: string[] = [];
    let next = first;
    do {
      let last = next;
      while (last < total && this.wraps(last)) last++;
      texts.push(this.typedOn(next, last));
      next = last + 1;
    } while (this.row(next, ROW_DATA.SEMANTIC_PROMPT) === PROMPT.PROMPT_CONTINUATION);
    const text = texts.join("\n").trim();
    if (!text) return null;
    const bottom = total - this.rows + this.cursor.y;
    if (next > bottom) return null; // it is being written
    let end = next;
    while (end < total && this.row(end, ROW_DATA.SEMANTIC_PROMPT) !== PROMPT.PROMPT) end++;
    return { text, first, from: next, to: Math.min(end - 1, end === total ? bottom : end) };
  }

  /** The letters that the user has typed there. */
  private typedOn(from: number, to: number): string {
    const spots: Place[] = [];
    for (let y = from; y <= to; y++) {
      for (let x = 0; x < this.cols; x++) {
        if (!this.find(POINT.SCREEN, x, y)) continue;
        this.x.ghostty_grid_ref_cell(this.room + REF_AT, this.room + OUT_AT);
        const high = this.view().getUint32(this.room + OUT_AT + 4, true);
        const isEmpty = !((this.view().getUint32(this.room + OUT_AT, true) >>> 2) & 0x1fffff);
        if (((high >>> 14) & 3) === INPUT && !isEmpty) spots.push({ x, y });
      }
    }
    const [first, last] = [spots[0], spots.at(-1)];
    return first && last ? this.between(first, last) : "";
  }

  printedBy({ from, to }: Command): string {
    return from > to ? "" : this.between({ x: 0, y: from }, { x: this.cols - 1, y: to });
  }

  /** The address that a program has put behind a letter of the screen. */
  linkAt(x: number, y: number): string | null {
    if (!this.find(POINT.VIEWPORT, x, y)) return null;
    const { room } = this;
    const { ghostty_grid_ref_hyperlink_uri: read } = this.x;
    if (read(room + REF_AT, room, 1024, room + OUT_AT) !== 0) return null;
    const length = this.view().getUint32(room + OUT_AT, true);
    return length ? decoder.decode(new Uint8Array(this.x.memory.buffer, room, length)) : null;
  }

  // The selection, as Ghostty makes it: by letters, words after two presses, lines after three

  /** `place`: in pixels, from the corner of the screen. */
  select(kind: "press" | "drag" | "release", place: Place, width: number, height: number) {
    const { x, room } = this;
    this.gesture ??= {
      handle: this.made(x.ghostty_selection_gesture_new(0, this.slot)),
      press: this.made(x.ghostty_selection_gesture_event_new(0, this.slot, EVENT.PRESS)),
      release: this.made(x.ghostty_selection_gesture_event_new(0, this.slot, EVENT.RELEASE)),
      drag: this.made(x.ghostty_selection_gesture_event_new(0, this.slot, EVENT.DRAG)),
    };
    const event = this.gesture[kind];
    const row = Math.max(0, Math.min(this.rows - 1, Math.floor(place.y / height)));
    if (!this.find(POINT.VIEWPORT, Math.floor(place.x / width), row)) return;
    const set = (option: number, at: number) =>
      x.ghostty_selection_gesture_event_set(event, option, at);
    set(GESTURE.REF, room + REF_AT);
    const view = this.view();
    if (kind !== "release") {
      view.setFloat64(room, place.x, true);
      view.setFloat64(room + 8, place.y, true);
      set(GESTURE.POSITION, room);
    }
    if (kind === "press") {
      view.setFloat64(room, width, true);
      set(GESTURE.REPEAT_DISTANCE, room);
      view.setBigUint64(room, BigInt(Math.round(performance.now() * 1e6)), true);
      set(GESTURE.TIME_NS, room);
      view.setBigUint64(room, 500_000_000n, true);
      set(GESTURE.REPEAT_INTERVAL_NS, room);
    }
    if (kind === "drag") {
      [this.cols, width, 0, Math.round(this.rows * height)].forEach((value, i) => {
        view.setUint32(room + i * 4, value, true);
      });
      set(GESTURE.GEOMETRY, room);
    }
    const { ghostty_selection_gesture_event: send } = x;
    const found = send(this.gesture.handle, this.handle, event, room + SPAN_AT) === 0;
    if (found) x.ghostty_terminal_set(this.handle, OPTION.SELECTION, room + SPAN_AT);
    else if (kind === "press") this.selectNothing();
  }

  selectAll() {
    const { ghostty_terminal_select_all: all } = this.x;
    if (all(this.handle, this.room + SPAN_AT) !== 0) return;
    this.x.ghostty_terminal_set(this.handle, OPTION.SELECTION, this.room + SPAN_AT);
  }

  selectNothing() {
    this.x.ghostty_terminal_set(this.handle, OPTION.SELECTION, 0);
  }

  /** Empty when nothing is selected. */
  selected(): string {
    const { ghostty_terminal_get: get } = this.x;
    const isSome = get(this.handle, DATA.SELECTION, this.room + SPAN_AT) === 0;
    return isSome ? this.format() : "";
  }

  // What the user does, in the words that the program expects

  private bytes(encode: (at: number, room: number, length: number) => number): Uint8Array {
    if (encode(this.room, 1024, this.room + OUT_AT) !== 0) return new Uint8Array();
    const length = this.view().getUint32(this.room + OUT_AT, true);
    return new Uint8Array(this.x.memory.buffer, this.room, length).slice();
  }

  key({ action, key, mods, text }: Press): Uint8Array {
    const { x, engine, room } = this;
    const { keys, press } = engine;
    const letters = encoder.encode(text);
    new Uint8Array(x.memory.buffer).set(letters.subarray(0, 64), room + 1024);
    const view = this.view();
    view.setUint32(room, room + 1024, true);
    view.setUint32(room + 4, Math.min(64, letters.length), true);
    x.ghostty_key_encoder_set_from_terminal(keys, this.handle);
    x.ghostty_key_event_set_action(press, ACTIONS[action]);
    x.ghostty_key_event_set_key(press, key);
    x.ghostty_key_event_set_mods(press, mods);
    // Shift has already changed the letter.
    x.ghostty_key_event_set_consumed_mods(press, text ? mods & MODS.shift : 0);
    x.ghostty_key_event_set_utf8(press, room);
    const plain = text.toLowerCase().codePointAt(0) ?? 0;
    x.ghostty_key_event_set_unshifted_codepoint(press, plain);
    return this.bytes((at, size, out) =>
      x.ghostty_key_encoder_encode(keys, press, at, size, out),
    );
  }

  /** `button`: null when the mouse only moves. */
  move(
    action: "press" | "release" | "motion",
    button: Button | null,
    place: Place,
    mods: number,
    letter: Place,
  ): Uint8Array {
    const { x, engine, room } = this;
    const { mouse, move } = engine;
    x.ghostty_mouse_encoder_set_from_terminal(mouse, this.handle);
    const size = [36, letter.x * this.cols, letter.y * this.rows, letter.x, letter.y, 0, 0, 0, 0];
    const view = this.view();
    size.forEach((value, i) => {
      view.setUint32(room + i * 4, value, true);
    });
    x.ghostty_mouse_encoder_set(mouse, MOUSE.SIZE, room);
    view.setUint8(room, button && action !== "release" ? 1 : 0);
    x.ghostty_mouse_encoder_set(mouse, MOUSE.ANY_BUTTON_PRESSED, room);
    x.ghostty_mouse_event_set_action(move, { press: 0, release: 1, motion: 2 }[action]);
    if (button) x.ghostty_mouse_event_set_button(move, BUTTONS[button]);
    else x.ghostty_mouse_event_clear_button(move);
    x.ghostty_mouse_event_set_mods(move, mods);
    view.setFloat32(room, place.x, true);
    view.setFloat32(room + 4, place.y, true);
    x.ghostty_mouse_event_set_position(move, room);
    return this.bytes((at, length, out) =>
      x.ghostty_mouse_encoder_encode(mouse, move, at, length, out),
    );
  }

  /** Between two marks when the program knows them, so that it does not obey each line. */
  paste(text: string): Uint8Array {
    const { x } = this;
    const letters = encoder.encode(text);
    if (!letters.length) return letters;
    const size = letters.length * 2 + 32;
    const at = x.ghostty_wasm_alloc(letters.length);
    const to = x.ghostty_wasm_alloc(size);
    new Uint8Array(x.memory.buffer).set(letters, at);
    const marks = this.has(MODE.PASTE) ? 1 : 0;
    const out = this.room + OUT_AT;
    const isGood = x.ghostty_paste_encode(at, letters.length, marks, to, size, out) === 0;
    const length = isGood ? this.view().getUint32(out, true) : 0;
    const bytes = new Uint8Array(x.memory.buffer, to, length).slice();
    x.ghostty_wasm_free(at, letters.length);
    x.ghostty_wasm_free(to, size);
    return bytes;
  }

  free() {
    const { x, gesture } = this;
    listening.delete(this.handle);
    if (gesture) {
      x.ghostty_selection_gesture_event_free(gesture.press);
      x.ghostty_selection_gesture_event_free(gesture.release);
      x.ghostty_selection_gesture_event_free(gesture.drag);
      x.ghostty_selection_gesture_free(gesture.handle, this.handle);
    }
    x.ghostty_render_state_row_cells_free(this.cellsOf);
    x.ghostty_render_state_row_iterator_free(this.rowsOf);
    x.ghostty_render_state_free(this.frame);
    x.ghostty_terminal_free(this.handle);
    x.ghostty_wasm_free(this.room, ROOM);
    x.ghostty_wasm_free_opaque(this.slot);
  }
}

/** Colours 16 to 255, the same everywhere. */
const CUBE: Rgb[] = [
  ...Array.from({ length: 216 }, (_, i) => {
    const level = (n: number) => (n ? n * 40 + 55 : 0);
    const [red, green, blue] = [Math.floor(i / 36), Math.floor(i / 6) % 6, i % 6];
    return (level(red) << 16) | (level(green) << 8) | level(blue);
  }),
  ...Array.from({ length: 24 }, (_, i) => (i * 10 + 8) * 0x010101),
];
