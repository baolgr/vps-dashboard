/** A small canvas drawn pixel by pixel, then enlarged without smoothing. */

/** Rows of three bits, for the sign of the money spent. */
const GLYPHS: Record<string, string> = {
  0: "75557",
  1: "26227",
  2: "71747",
  3: "71717",
  4: "55711",
  5: "74717",
  6: "74757",
  7: "71111",
  8: "75757",
  9: "75717",
  S: "74717",
  K: "55655",
  ".": "00002",
};

type TreeColors = readonly [light: string, mid: string, dark: string, deep: string, trunk: string];

const channels = (color: string) =>
  [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16));

export function mix(from: string, to: string, share: number): string {
  const end = channels(to);
  const mixed = channels(from).map((value, i) =>
    Math.round(value + ((end[i] ?? 0) - value) * share),
  );
  return "#" + mixed.map((value) => value.toString(16).padStart(2, "0")).join("");
}

export class Layer {
  readonly canvas = document.createElement("canvas");
  readonly pen: CanvasRenderingContext2D;
  private state = 7;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.canvas.width = width;
    this.canvas.height = height;
    // Small and rarely drawn: the processor's memory is enough.
    const pen = this.canvas.getContext("2d", { willReadFrequently: true });
    if (!pen) throw new Error("This browser cannot draw");
    this.pen = pen;
  }

  /** The same seed always gives the same drawing. */
  seed(value: number) {
    this.state = value;
  }

  random(): number {
    this.state = (this.state * 16807) % 2147483647;
    return (this.state - 1) / 2147483646;
  }

  /** Safari keeps the memory of a canvas until its size is 0. */
  release() {
    this.canvas.width = 0;
  }

  rect(x: number, y: number, width: number, height: number, color: string) {
    this.pen.fillStyle = color;
    this.pen.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
  }

  dot(x: number, y: number, color: string) {
    this.pen.fillStyle = color;
    this.pen.fillRect(x, y, 1, 1);
  }

  disc(x: number, y: number, radius: number, color: string) {
    for (let j = -radius; j <= radius; j++) {
      const half = Math.floor(Math.sqrt(radius * radius - j * j + radius * 0.7));
      this.rect(x - half, y + j, 2 * half + 1, 1, color);
    }
  }

  text(text: string, x: number, y: number, color: string, size: number) {
    for (const character of text) {
      if (character === "$") this.rect(x + size, y - size, size, 7 * size, color);
      const rows = GLYPHS[character === "$" ? "S" : character] ?? "";
      [...rows].forEach((row, j) => {
        for (let i = 0; i < 3; i++) {
          if ((Number(row) >> (2 - i)) & 1) {
            this.rect(x + i * size, y + j * size, size, size, color);
          }
        }
      });
      x += textWidth(character) * size;
    }
  }

  /** One mass of shadow, then groups of light. */
  tree(x: number, y: number, size: number, colors: TreeColors) {
    const [light, mid, dark, deep, trunk] = colors;
    this.rect(x - size * 0.06, y - size * 0.7, Math.max(2, size * 0.13), size * 0.7, trunk);
    this.rect(x + size * 0.02, y - size * 0.55, 1, size * 0.3, deep);
    const blob = (cx: number, cy: number, radius: number, color: string) => {
      for (let j = -radius; j <= radius; j++) {
        for (let i = -radius * 1.2; i <= radius * 1.2; i++) {
          const inside = radius * radius * (0.8 + 0.35 * this.random());
          if ((i / 1.2) ** 2 + j * j < inside) this.rect(cx + i, cy + j, 1, 1, color);
        }
      }
    };
    const lobes = [
      [0, -1.15, 0.5],
      [-0.5, -0.9, 0.38],
      [0.52, -0.88, 0.4],
      [-0.15, -0.75, 0.42],
      [0.25, -1.4, 0.3],
    ].map(([a = 0, b = 0, r = 0]) => ({ x: x + a * size, y: y + b * size, r: r * size }));
    for (const lobe of lobes) blob(lobe.x, lobe.y + size * 0.06, lobe.r, deep);
    for (const lobe of lobes) {
      blob(lobe.x - size * 0.03, lobe.y - size * 0.02, lobe.r * 0.86, dark);
    }
    for (const lobe of lobes) {
      blob(lobe.x - lobe.r * 0.22, lobe.y - lobe.r * 0.3, lobe.r * 0.6, mid);
    }
    for (const lobe of lobes) {
      for (let k = 0; k < 4; k++) {
        const left = lobe.r * (0.1 + 0.5 * this.random());
        const up = lobe.r * (0.3 + 0.45 * this.random());
        blob(lobe.x - left, lobe.y - up, Math.max(1, lobe.r * 0.14), light);
      }
    }
  }
}

export const textWidth = (text: string) =>
  [...text].reduce((width, character) => width + (character === "." ? 3 : 4), 0);
