/** Lines, corners, blocks and arrows are drawn, not written, so that they join without a gap, as Ghostty does. */

type Pen = CanvasRenderingContext2D;

/** Thickness towards the left, the top, the right and the bottom: 0 nothing, 1 thin, 2 thick, 3 double. */
const LINES: Record<string, string> = {
  "─": "1010", "━": "2020", "│": "0101", "┃": "0202", "┌": "0011", "┐": "1001", "└": "0110", "┘": "1100",
  "├": "0111", "┤": "1101", "┬": "1011", "┴": "1110", "┼": "1111", "┏": "0022", "┓": "2002", "┗": "0220",
  "┛": "2200", "┣": "0222", "┫": "2202", "┳": "2022", "┻": "2220", "╋": "2222", "╴": "1000", "╵": "0100",
  "╶": "0010", "╷": "0001", "╸": "2000", "╹": "0200", "╺": "0020", "╻": "0002", "═": "3030", "║": "0303",
  "╔": "0033", "╗": "3003", "╚": "0330", "╝": "3300", "╠": "0333", "╣": "3303", "╦": "3033", "╩": "3330", "╬": "3333",
};
const ROUND: Record<string, [number, number]> = { "╭": [1, 1], "╮": [-1, 1], "╰": [1, -1], "╯": [-1, -1] };

/** False when the character is an ordinary letter. */
export function boxes(pen: Pen, text: string, x: number, y: number, w: number, h: number): boolean {
  const code = text.codePointAt(0) ?? 0;
  if (code < 0x2500 || (code > 0x28ff && code < 0xe0b0) || code > 0xe0b3) return false;
  const thin = Math.max(1, Math.round(w / 8));
  const dot = 1 / devicePixelRatio;
  const whole = (value: number) => Math.round(value / dot) * dot;
  const cx = whole(x + (w - thin) / 2);
  const cy = whole(y + (h - thin) / 2);
  const round = ROUND[text];
  if (round) {
    const [dx, dy] = round;
    const [mx, my] = [cx + thin / 2, cy + thin / 2];
    const r = Math.min(w, h) / 2;
    pen.strokeStyle = pen.fillStyle;
    pen.lineWidth = thin;
    pen.beginPath();
    pen.moveTo(mx, dy > 0 ? y + h : y);
    pen.lineTo(mx, my + dy * r);
    pen.quadraticCurveTo(mx, my, mx + dx * r, my);
    pen.lineTo(dx > 0 ? x + w : x, my);
    pen.stroke();
    return true;
  }
  const sides = LINES[text];
  if (sides) {
    [...sides].forEach((side, i) => {
      const size = side === "2" ? thin * 2 : thin;
      const offsets = side === "3" ? [-thin, thin] : side === "0" ? [] : [0];
      for (const offset of offsets) {
        const [a, b] = [cx - (size - thin) / 2 + offset, cy - (size - thin) / 2 + offset];
        if (i === 0) pen.fillRect(x, b, cx + thin - x, size);
        if (i === 1) pen.fillRect(a, y, size, cy + thin - y);
        if (i === 2) pen.fillRect(cx, b, x + w - cx, size);
        if (i === 3) pen.fillRect(a, cy, size, y + h - cy);
      }
    });
    return true;
  }
  if (code >= 0x2581 && code <= 0x2588) {
    const part = whole((h * (code - 0x2580)) / 8);
    pen.fillRect(x, y + h - part, w, part);
    return true;
  }
  if (code >= 0x2589 && code <= 0x258f) {
    pen.fillRect(x, y, whole((w * (0x2590 - code)) / 8), h);
    return true;
  }
  if (code === 0x2580) {
    pen.fillRect(x, y, w, whole(h / 2));
    return true;
  }
  if (code === 0x2590) {
    pen.fillRect(x + w / 2, y, w / 2, h);
    return true;
  }
  if (code >= 0x2591 && code <= 0x2593) {
    const alpha = pen.globalAlpha;
    pen.globalAlpha = alpha * (code - 0x2590) * 0.25;
    pen.fillRect(x, y, w, h);
    pen.globalAlpha = alpha;
    return true;
  }
  if (code >= 0x2596 && code <= 0x259f) {
    // One bit for each quarter: top left, top right, bottom left, bottom right
    const quarters = [4, 8, 1, 13, 9, 7, 11, 2, 6, 14][code - 0x2596] ?? 0;
    [1, 2, 4, 8].forEach((bit, i) => {
      if (quarters & bit) pen.fillRect(x + (i % 2) * (w / 2), y + (i >> 1) * (h / 2), w / 2, h / 2);
    });
    return true;
  }
  if (code >= 0x2800 && code <= 0x28ff) {
    const bits = code - 0x2800;
    const size = Math.max(1, whole(w / 5));
    // Six dots in two columns, then the two of the last line.
    for (let i = 0; i < 8; i++) {
      if (!(bits & (1 << i))) continue;
      const [dx, dy] = i < 6 ? [Math.floor(i / 3), i % 3] : [i - 6, 3];
      const [left, top] = [x + (dx + 0.5) * (w / 2), y + (dy + 0.5) * (h / 4)];
      pen.fillRect(whole(left - size / 2), whole(top - size / 2), size, size);
    }
    return true;
  }
  if (code >= 0xe0b0 && code <= 0xe0b3) {
    const [near, far] = code < 0xe0b2 ? [x, x + w] : [x + w, x];
    pen.beginPath();
    pen.moveTo(near, y);
    pen.lineTo(far, y + h / 2);
    pen.lineTo(near, y + h);
    if (code % 2 === 0) pen.fill();
    else {
      pen.strokeStyle = pen.fillStyle;
      pen.lineWidth = thin;
      pen.stroke();
    }
    return true;
  }
  return false;
}
