/** What carries no information: clouds, stars, the moon, the far city, the water. */

import { Layer, mix } from "./layer";
import type { Colors } from "./colors";

/** Big lobes, each crowned with smaller ones, flat tones, light from the upper left. */
export function drawCloud(width: number, height: number, seed: number): Layer {
  const layer = new Layer(width, height);
  const base = height - 3;
  const random = () => layer.random();
  const lobes: [x: number, y: number, radius: number][] = [];
  layer.seed(seed);
  for (let i = 0; i < 5; i++) random();
  const count = Math.max(3, Math.round((width / height) * 2.1));
  for (let i = 0; i < count; i++) {
    const along = (i + 0.5) / count;
    const swell = Math.sin(Math.PI * Math.min(1, along * 1.08)) ** 0.75;
    const radius = height * (0.12 + 0.2 * swell) * (0.85 + 0.3 * random());
    const x = width * (0.17 + 0.66 * along);
    const lift = (height * 0.86 - radius * 1.9) * swell * (0.25 + 0.6 * random());
    const y = base - radius * 0.5 - lift;
    lobes.push([x, y, radius], [x + radius * 0.3, base - radius * 0.55, radius * 0.95]);
    for (let k = 0; k < 5; k++) {
      const angle = -Math.PI * (0.08 + (0.84 * (k + random() * 0.6)) / 5);
      const small = radius * (0.34 + 0.2 * random());
      lobes.push([
        x + Math.cos(angle) * radius * 0.86,
        y + Math.sin(angle) * radius * 0.86,
        small,
      ]);
    }
  }
  lobes.sort((a, b) => a[1] + a[2] * 0.4 - b[1] - b[2] * 0.4);
  for (const [x, y, radius] of lobes) {
    for (let j = Math.floor(y - radius); j <= Math.min(base, y + radius); j++) {
      for (let i = Math.floor(x - radius); i <= x + radius; i++) {
        const a = (i - x) / radius;
        const b = (j - y) / radius;
        const far = a * a + b * b;
        if (far > 1 || i < 0 || j < 0) continue;
        const light = -a * 0.45 - b * 0.75 + Math.sqrt(1 - far) * 0.3;
        const tone = light * 0.5 + 0.62 - (j / base) ** 1.6 * 0.9;
        const color =
          tone > 0.4 ? "#ffffff" : tone > 0.1 ? "#f1f8fd" : tone > -0.12 ? "#cfe4f3" : "#b3d2e8";
        layer.dot(i, j, color);
      }
    }
  }
  return layer;
}

/** Two planes of far buildings, closer to the sky the farther they are. */
export function drawFarCity(
  width: number,
  height: number,
  /** The same buildings on every page: their size does not follow the scale of a page. */
  world: number,
  { phone, night, colors }: { phone: boolean; night: boolean; colors: Colors },
): Layer {
  const layer = new Layer(width, height);
  const random = () => layer.random();
  const start = Math.round((width - world) / 2) - 10;
  const ground = phone ? 24 : 34;
  layer.rect(0, height - ground, width, ground, colors.far[0]);
  const planes = [
    { low: 0.62, high: 1, color: colors.far[0] },
    { low: 0.38, high: 0.72, color: colors.far[1] },
  ];
  planes.forEach(({ low, high, color }, plane) => {
    const tall = phone ? 74 : 96;
    const floor = phone ? 12 : 18;
    if (plane) layer.rect(0, height - floor, width, floor, colors.far[1]);
    for (const side of [1, -1]) {
      layer.seed((phone ? 11 : 23) + plane * 7 + side);
      for (let x = start; side > 0 ? x < width : x > 0; ) {
        const w = (phone ? 11 : 15) + Math.floor(random() * (phone ? 13 : 24));
        const gap = Math.floor(random() * 5);
        if (side < 0) x -= w;
        const middle = 0.55 + 0.45 * Math.exp(-((((x - start) / world - 0.52) / 0.3) ** 2));
        const h = tall * (low + random() * (high - low)) * middle;
        const y = Math.round(height - h);
        const roof = random();
        layer.rect(x, y, w, h, color);
        if (roof > 0.6) layer.rect(x + w * 0.2, y - 5, w * 0.6, 5, color);
        if (roof > 0.8) layer.rect(x + w * 0.5, y - 14, 1, 9, color);
        if (night) {
          for (let k = 0; k < (w * h) / 90; k++) {
            const i = x + 2 + Math.floor(random() * (w - 4));
            const j = y + 4 + Math.floor(random() * (h - 8));
            layer.rect(i - (i % 2), j - (j % 3), 1, 1, random() > 0.3 ? "#b08a50" : "#5d8b93");
          }
        }
        x += side > 0 ? w + gap : -gap;
      }
    }
  });
  // Haze near the ground
  layer.pen.globalCompositeOperation = "source-atop";
  for (let j = 0; j < 40; j++) {
    layer.pen.globalAlpha = 0.7 * (j / 40) ** 1.6;
    layer.rect(0, height - 40 + j, width, 1, night ? "#7a5a38" : "#f7f3e8");
  }
  layer.pen.globalAlpha = 1;
  return layer;
}

export function drawStars(layer: Layer, ground: number, sky: number, scale: number, phone: boolean) {
  const { width } = layer;
  layer.seed(9);
  for (let i = 0; i < width / 9; i++) {
    const x = Math.floor(layer.random() * width);
    const y = Math.floor(layer.random() ** 1.4 * ground * 0.62);
    // None behind the words
    if ((phone || Math.abs(x - width / 2) * scale < 330) && y < ground - sky + 6) continue;
    layer.dot(x, y, layer.random() > 0.8 ? "#e9dfc0" : "#4e6b7c");
  }
}

export function drawMoon(layer: Layer, x: number, y: number, radius: number) {
  layer.disc(x, y, radius, "#ecd9a6");
  layer.disc(x - 1, y - 1, radius - 2, "#f8ebc4");
  layer.disc(x - 4, y - 4, radius - 9, "#fff6db");
  const craters = [
    [-0.3, 0.1, 0.17],
    [0.25, -0.34, 0.13],
    [0.38, 0.22, 0.2],
    [-0.05, 0.52, 0.12],
    [-0.42, -0.4, 0.08],
  ];
  for (const [a = 0, b = 0, r = 0] of craters) {
    const size = Math.max(1, Math.round(r * radius));
    layer.disc(Math.round(x + a * radius), Math.round(y + b * radius), size, "#ecdcae");
  }
}

/** The city upside down, its lights drawn out into long streaks. */
export function drawWater(
  city: Layer,
  lights: Layer,
  depth: number,
  { phone, night, moon }: { phone: boolean; night: boolean; moon: number | null },
): Layer {
  const { width, height: ground } = city;
  const water = new Layer(width, depth);
  // Two sheets that sway in opposite directions
  const sheets = [new Layer(width, depth), new Layer(width, depth)] as const;
  const swayer = sheets[0];
  swayer.seed(31);
  const sway = Array.from({ length: depth }, () => swayer.random());
  for (let j = 4; j < depth; j++) {
    const far = (j - 4) / (depth - 4);
    const { pen } = sheets[Math.floor(j / 2 + Math.sin(j) * 0.6) % 2 ? 1 : 0];
    const from = ground - 1 - Math.round((j - 4) * 1.35);
    if (from < 2) break;
    const shift = Math.round(((sway[j >> 1] ?? 0) - 0.5) * (1 + far * 7));
    pen.globalAlpha = (night ? 0.5 : 0.42) * (1 - far) ** 1.2;
    pen.drawImage(city.canvas, 0, from, width, 1, shift, j, width, 1);
    const reach = Math.round(3 + far * 30);
    pen.globalCompositeOperation = night ? "lighter" : "source-over";
    pen.globalAlpha = (night ? 0.2 : 0.1) * (1 - far) ** 0.8 * (j % 3 ? 1 : 0.4);
    for (let q = -reach; q <= reach; q += Math.max(2, Math.round(reach / 4))) {
      const row = from + q;
      if (row > 0 && row < ground) {
        pen.drawImage(lights.canvas, 0, row, width, 1, shift, j, width, 1);
      }
    }
    pen.globalCompositeOperation = "source-over";
  }
  for (const sheet of sheets) {
    water.pen.drawImage(sheet.canvas, 0, 0);
    sheet.release();
  }
  const { pen } = water;
  if (moon !== null) {
    water.seed(77);
    for (let j = 5; j < depth; j++) {
      const far = j / depth;
      const length = (phone ? 5 : 8) + 9 * Math.sin(j * 0.9) + (phone ? 9 : 15) * far;
      const shift = (water.random() - 0.5) * (3 + 14 * far);
      if (length < 3) continue;
      pen.globalAlpha = 0.5 * (1 - far) ** 1.1;
      water.rect(moon - length / 2 + shift, j, length, 1, "#f6dfa6");
    }
  }
  water.seed(6);
  for (let i = 0; i < width / 9; i++) {
    const j = 7 + water.random() ** 1.5 * (depth * 0.75);
    const length = 3 + (j / depth) * 16 * water.random();
    pen.globalAlpha = (night ? 0.16 : 0.5) * (1 - j / depth);
    water.rect(water.random() * width, j, length, 1, night ? "#8fb4b8" : "#ffffff");
  }
  pen.globalAlpha = 1;
  return water;
}

/** The lights halved four times, then enlarged. */
export function addGlow(picture: Layer, lights: Layer) {
  const sizes = [lights];
  for (let i = 0, last = lights; i < 4; i++) {
    const half = new Layer(Math.ceil(last.width / 2), Math.ceil(last.height / 2));
    half.pen.drawImage(last.canvas, 0, 0, half.width, half.height);
    sizes.push(half);
    last = half;
  }
  for (let i = 3; i > 0; i--) {
    const [big, small] = [sizes[i], sizes[i + 1]];
    if (!big || !small) continue;
    big.pen.globalAlpha = 0.6;
    big.pen.drawImage(small.canvas, 0, 0, big.width, big.height);
  }
  const glow = sizes[1];
  if (glow) {
    const { pen } = picture;
    pen.globalCompositeOperation = "screen";
    pen.globalAlpha = 0.8;
    pen.drawImage(glow.canvas, 0, 0, glow.width * 2, glow.height * 2);
    pen.globalCompositeOperation = "source-over";
    pen.globalAlpha = 1;
  }
  for (const layer of sizes.slice(1)) layer.release();
}

export function drawQuay(layer: Layer, ground: number, colors: Colors) {
  layer.rect(0, ground, layer.width, 1, colors.quay[0]);
  layer.rect(0, ground + 1, layer.width, 2, colors.quay[1]);
  layer.rect(0, ground + 3, layer.width, 1, colors.quay[2]);
}

export function drawCab(night: boolean): Layer {
  const cab = new Layer(20, 9);
  const body = night ? "#ffb54e" : "#ffb42f";
  const beam = night ? "#7fd6e6" : "#ffffff";
  cab.rect(8, 0, 3, 1, "#fff4cf");
  cab.rect(5, 1, 9, 1, body);
  cab.rect(4, 2, 11, 2, night ? "#35586a" : "#5d9fbd");
  cab.rect(5, 2, 3, 1, night ? "#6f9aa8" : "#b8dcea");
  cab.rect(9, 2, 1, 2, body);
  cab.rect(1, 4, 18, 2, body);
  cab.rect(0, 5, 20, 1, body);
  cab.rect(1, 6, 18, 1, night ? "#b66b2a" : "#e58a17");
  cab.rect(3, 7, 4, 1, beam);
  cab.rect(13, 7, 4, 1, beam);
  cab.rect(0, 4, 1, 1, "#ff5a48");
  cab.rect(19, 4, 1, 1, "#ffffff");
  for (let i = 6; i < 15; i += 2) cab.dot(i, 5, "#3a2a1c");
  return cab;
}

/** A wall lit from the water: lighter at the top, warmer at the bottom. */
export function drawWall(
  layer: Layer,
  x: number,
  y: number,
  width: number,
  height: number,
  [top, bottom]: readonly [string, string],
) {
  for (let j = 0; j < height; j++) {
    layer.rect(x, y + j, width, 1, mix(top, bottom, (j / height) ** 2));
  }
}
