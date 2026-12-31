/** The city repeats the rows under it: a window for an amount, a floor for a task or a session, a
 * taxi for a running job. One still picture, drawn once; then only the taxis move, because a job is
 * running. */

import { DAY, NIGHT, type Colors } from "./colors";
import { Layer, mix, textWidth } from "./layer";
import {
  addGlow,
  drawCab,
  drawCloud,
  drawFarCity,
  drawMoon,
  drawQuay,
  drawStars,
  drawWall,
  drawWater,
} from "./scenery";

export const BUILDINGS = ["cluster", "mistral", "agents", "server"] as const;
export type Building = (typeof BUILDINGS)[number];

export type Floor = "you" | "work" | "open" | "off";
export type Flag = "bad" | "wait" | "old";

export interface CityData {
  /** Windows out of 100. */
  used: number;
  reserved: number;
  running: number;
  /** Floors from the top. */
  mistral: Floor[];
  agents: Floor[];
  spent: string;
  /** Windows out of 50. */
  storage: number;
  memory: number;
  /** The light on the roof. */
  flags: Partial<Record<Building, Flag>>;
  /** No answer: the lights are out. */
  silent: Building[];
}

/** `null`: the whole city. A building: its page. "history": every roof light, no window. "terminal": the whole city,
 * far away under the window. */
export type Focus = Building | "history" | "terminal" | null;

export interface Geometry {
  phone: boolean;
  /** Size of a drawn pixel on the screen. */
  scale: number;
  /** Height of the wall under the water line, where the names are written on a phone. */
  wall: number;
  sky: number;
  water: number;
}

export function geometry(focus: Focus): Geometry {
  // Not `innerWidth`: on an iPhone it follows the zoom of two fingers.
  const phone = matchMedia("(max-width: 1239px)").matches;
  const low = matchMedia("(max-height: 499px)").matches;
  const density = Math.max(2, Math.round(devicePixelRatio));
  const fit = Math.floor((document.documentElement.clientWidth / 290) * density) / density;
  // All of its roofs in the little room that a phone leaves under the window.
  if (focus === "terminal" && phone) return { phone, scale: 2 / density, wall: 0, sky: 88, water: 14 };
  if (focus === "terminal") return { phone, scale: 1, wall: 0, sky: 122, water: 26 };
  if (phone) {
    return {
      phone,
      scale: Math.max(1, Math.min(low ? 1 : 2, fit)),
      wall: focus ? 0 : 32,
      sky: focus ? 88 : 124,
      water: focus ? 30 : 40,
    };
  }
  const scale = focus && devicePixelRatio >= 2 ? 1.5 : 2;
  return { phone, scale, wall: 0, sky: focus ? 122 : 144, water: 29 };
}

/** The room that the city takes under the title. */
export const stageHeight = (focus: Focus) => {
  const { sky, water, scale, wall } = geometry(focus);
  return (sky + water) * scale + wall;
};

/** Three figures at most on the sign; the row under the city gives the exact amount. */
export function price(value: number): string {
  if (value < 9.995) return "$" + value.toFixed(2);
  return value < 9999.5 ? `$${Math.round(value)}` : `$${Math.round(value / 1000)}K`;
}

const px = (value: number) => `${value}px`;

function add(parent: Element, className: string, style: Partial<CSSStyleDeclaration>): HTMLElement {
  const element = document.createElement("div");
  element.className = className;
  Object.assign(element.style, style);
  parent.append(element);
  return element;
}

export function drawCity(stage: HTMLElement, night: boolean, focus: Focus, data: CityData) {
  const { phone, scale, wall, sky, water: depth } = geometry(focus);
  const colors = night ? NIGHT : DAY;
  const line = stage.clientHeight - depth * scale - wall;
  const all = Math.ceil(line / scale);
  // On a phone, the window of the terminals hides the rest of the sky.
  const ground = focus === "terminal" && phone ? Math.min(all, sky + 12) : all;
  const width = Math.ceil(stage.clientWidth / scale);
  const box = add(stage, "in", { top: px(line - ground * scale) });
  stage.style.setProperty("--q", px(line));

  const place = (layer: Layer, x: number, y: number, parent: Element = box) => {
    layer.canvas.className = "px";
    Object.assign(layer.canvas.style, {
      left: px(x * scale),
      top: px(y * scale),
      width: px(layer.width * scale),
      height: px(layer.height * scale),
    });
    parent.append(layer.canvas);
  };

  const world = focus && !phone ? (width * scale) / 2 : width;
  const far = drawFarCity(width, ground, world, { phone, night, colors });
  const town = new Town(width, ground, depth, { phone, scale, night, colors, focus, data });
  town.draw();
  const { picture, lights } = town;

  const still = new Layer(width, ground + 4);
  const moon = night && !focus ? width * (phone ? 0.56 : 0.5) : null;
  if (night) drawStars(still, ground, sky, scale, phone);
  if (moon !== null) {
    const x = Math.round(moon);
    const y = ground - (phone ? 80 : 98);
    add(box, "moonlight", { left: px(x * scale), top: px(y * scale) });
    drawMoon(still, x, y, phone ? 21 : 31);
    lights.disc(x, y, 1, "#000000");
  } else if (!night && !focus) {
    const clouds = phone
      ? [{ w: 104, h: 46, seed: 5, x: width * 0.41, y: ground - sky + 10 }]
      : [
          { w: 134, h: 50, seed: 8, x: width * 0.77, y: ground - sky - 76 },
          { w: 84, h: 32, seed: 5, x: width * 0.1, y: ground - sky - 58 },
        ];
    for (const { w, h, seed, x, y } of clouds) place(drawCloud(w, h, seed), x, y);
  }
  still.pen.drawImage(far.canvas, 0, 0);

  const mirrored = new Layer(width, ground);
  mirrored.pen.drawImage(far.canvas, 0, 0);
  mirrored.pen.drawImage(picture.canvas, 0, 0);
  const lit = new Layer(width, ground);
  lit.pen.drawImage(lights.canvas, 0, 0);

  still.pen.drawImage(picture.canvas, 0, 0);
  if (night) {
    addGlow(still, lights);
    // The windows again, on top of the glow, so that each keeps its exact colour.
    picture.pen.globalCompositeOperation = "destination-in";
    picture.pen.drawImage(lights.canvas, 0, 0);
    still.pen.drawImage(picture.canvas, 0, 0);
  }
  place(still, 0, 0);
  add(box, "water", { top: px(ground * scale) });
  place(drawWater(mirrored, lit, depth, { phone, night, moon }), 0, ground + wall / scale);
  for (const layer of [picture, lights, far, mirrored, lit]) layer.release();

  addDoors(box, town, wall, stage.clientWidth);
  for (const [x, y, flag] of town.beacons) {
    add(box, `beacon ${flag}`, { left: px((x + 0.5) * scale), top: px(y * scale) });
  }
  if (!focus && !data.silent.includes("cluster")) {
    const seats = Math.min(data.running, phone ? 4 : 7);
    addTaxis(box, seats, { night, phone, scale, width, top: ground - sky });
  }
}

/** A building opens its page. The navigation says the same to those who do not see the drawing. */
function addDoors(box: HTMLElement, town: Town, wall: number, stageWidth: number) {
  const { phone, scale, focus, ground } = town;
  const names = { cluster: "Cluster", mistral: "Mistral", agents: "Agents", server: "Server" };
  BUILDINGS.forEach((building, n) => {
    if (focus === building) return;
    const width = phone ? stageWidth / 4 : 250 * town.zoom;
    const height = phone ? 90 : 118;
    const door = document.createElement("a");
    door.href = `#${building}`;
    door.className = "door";
    door.dataset["to"] = building;
    door.tabIndex = -1;
    door.ariaHidden = "true";
    Object.assign(door.style, {
      left: px(town.center(n) * scale - width / 2),
      top: px((ground - height) * scale),
      width: px(width),
      height: px(height * scale + (wall ? 34 : 0)),
    });
    if (wall) door.textContent = names[building];
    box.append(door);
  });
}

/** Spread over the whole width at one constant speed, so that they never bunch up. */
function addTaxis(
  box: HTMLElement,
  count: number,
  view: { night: boolean; phone: boolean; scale: number; width: number; top: number },
) {
  const { night, phone, scale, width, top } = view;
  const road = (width + 20) * scale;
  const seconds = road / 2.5;
  const lanes = phone ? [10, 22, 15] : [4, 11, 7];
  const irregular = [0, 0.22, -0.12, 0.14, -0.2, 0.1, 0];
  for (let i = 0; i < count; i++) {
    const start = (i + 0.3 + (irregular[i] ?? 0)) / count + 0.08;
    // The clock of the page: a new drawing puts the taxis where they were.
    const at = (start + performance.now() / 1000 / seconds) % 1;
    const taxi = add(box, "taxi", {
      top: px((top + (lanes[i % 3] ?? 0)) * scale),
      transform: `translateX(${at * road - 20 * scale}px)`,
      animation: `tx ${seconds}s linear ${-at * seconds}s infinite`,
    });
    taxi.style.setProperty("--from", px(-20 * scale));
    taxi.style.setProperty("--to", px(width * scale));
    if (night) {
      add(taxi, "trail", {
        width: px(14 * scale),
        height: px(scale),
        left: px(-13 * scale),
        top: px(4 * scale),
      });
    }
    const { canvas } = drawCab(night);
    canvas.className = "px";
    Object.assign(canvas.style, { width: px(20 * scale), height: px(9 * scale) });
    taxi.append(canvas);
  }
}

interface TownView {
  phone: boolean;
  scale: number;
  night: boolean;
  colors: Colors;
  focus: Focus;
  data: CityData;
}

/** The four buildings, the trees and the lamps. */
class Town {
  readonly picture: Layer;
  /** Only what shines, for the glow and the water. */
  readonly lights: Layer;
  readonly beacons: [x: number, y: number, flag: Flag][] = [];
  readonly phone: boolean;
  readonly scale: number;
  readonly focus: Focus;
  readonly zoom: number;
  private readonly night: boolean;
  private readonly colors: Colors;
  private readonly data: CityData;
  private readonly pane: number;
  private readonly gap: number;
  private readonly pad: number;
  private readonly base: number;

  constructor(
    private readonly width: number,
    readonly ground: number,
    depth: number,
    view: TownView,
  ) {
    this.picture = new Layer(width, ground + depth);
    this.lights = new Layer(width, ground + depth);
    this.phone = view.phone;
    this.scale = view.scale;
    this.night = view.night;
    this.colors = view.colors;
    this.focus = view.focus;
    this.data = view.data;
    this.zoom = view.focus && !view.phone ? view.scale / 2 : 1;
    this.pane = view.phone ? 3 : 4;
    this.gap = view.phone ? 1 : 2;
    this.pad = view.phone ? 5 : 9;
    this.base = view.phone ? 13 : 20;
  }

  draw() {
    this.drawCluster();
    this.drawMistral();
    this.drawAgents();
    this.drawServer();
    this.drawStreet();
    drawQuay(this.picture, this.ground, this.colors);
  }

  /** The middle of a building: above its column on Home. */
  center(n: number): number {
    if (this.phone) return Math.round(([0.135, 0.385, 0.62, 0.86][n] ?? 0) * this.width);
    const columns = Math.min(1280, this.width * this.scale) - 80;
    const column = (columns - 3 * 56) / 4;
    return Math.round(this.width / 2 + (((n - 1.5) * (column + 56)) / this.scale) * this.zoom);
  }

  /** Ten windows and their gaps. */
  private get tower(): number {
    return 10 * this.pane + 9 * this.gap;
  }

  private get halfTower(): number {
    return 5 * this.pane + 4 * this.gap;
  }

  private isOn(building: Building): boolean {
    const shown = !this.focus || this.focus === "terminal" || this.focus === building;
    return shown && !this.data.silent.includes(building);
  }

  private flag(building: Building, x: number, y: number) {
    const flag = this.data.flags[building];
    const shown =
      !this.focus || ["history", "terminal", building].includes(this.focus);
    if (flag && shown) this.beacons.push([x, y, flag]);
  }

  private shine(x: number, y: number, width: number, height: number, color: string) {
    this.picture.rect(x, y, width, height, color);
    this.lights.rect(x, y, width, height, color);
  }

  private house(center: number, width: number, height: number, building: Building) {
    const { picture, colors, phone, night, ground, pad } = this;
    const x = Math.round(center - width / 2);
    const y = ground - height;
    const side = phone ? 4 : 7;
    const lobby = phone ? 7 : 10;
    drawWall(picture, x, y, width, height, colors.wall);
    drawWall(picture, x + width, y, side, height, colors.side);
    picture.rect(x - 1, y - 2, width + 1, 2, colors.cap);
    picture.rect(x + width, y - 2, side + 1, 2, mix(colors.cap, colors.side[0], 0.6));
    picture.rect(x, y, width, 1, colors.edge);
    if (night) picture.rect(x, y, 1, height, "#24424d");
    const left = x + pad;
    const inner = width - pad * 2;
    const dark = night && !this.isOn(building);
    picture.rect(left, ground - lobby, inner, lobby - 1, dark ? colors.off : colors.lobby);
    for (let i = left + lobby; i < left + inner - 3; i += lobby) {
      picture.rect(i, ground - lobby, 1, lobby, colors.wall[0]);
    }
    const door = left + Math.floor(inner / 2) - 2;
    picture.rect(door, ground - lobby + 2, 4, lobby - 2, colors.door);
    picture.rect(left - 2, ground - lobby - 2, inner + 4, 2, colors.awning[0]);
    picture.rect(left - 2, ground - lobby, inner + 4, 1, colors.awning[1]);
    return { x, y };
  }

  private window(x: number, y: number, width: number, height: number, color: string) {
    this.shine(x, y, width, height, color);
    this.picture.rect(x, y, width, 1, mix(color, "#ffffff", 0.45));
  }

  /** Windows lit from the bottom: the amount used, then the amount reserved. */
  private windows(
    x: number,
    y: number,
    [columns, rows]: readonly [number, number],
    building: Building,
    used: number,
    reserved = 0,
  ) {
    const { pane, gap, colors } = this;
    const on = this.isOn(building);
    for (let n = 0; n < columns * rows; n++) {
      const left = x + (n % columns) * (pane + gap);
      const top = y + (rows - 1 - Math.floor(n / columns)) * (pane + gap);
      if (on && n < used) this.window(left, top, pane, pane, colors.amount);
      else {
        const color = on && n < used + reserved ? colors.reserved : colors.off;
        this.picture.rect(left, top, pane, pane, color);
      }
    }
  }

  private mast(x: number, y: number, height: number) {
    this.picture.rect(x, y - height, 1, height, this.colors.cap);
    this.picture.rect(x - 1, y - Math.round(height * 0.55), 3, 1, this.colors.cap);
  }

  /** The mast of a roof that has nothing else to carry the light. */
  private roofLight(building: Building, center: number, y: number) {
    if (!this.data.flags[building]) return;
    this.mast(center, y - 2, this.phone ? 10 : 14);
    this.flag(building, center, y - (this.phone ? 12 : 16));
  }

  private drawCluster() {
    const { tower, pad, phone, picture, colors } = this;
    const height = tower + pad + this.base + (phone ? 4 : 8);
    const { x, y } = this.house(this.center(0), tower + pad * 2, height, "cluster");
    const { used, reserved } = this.data;
    this.windows(x + pad, y + pad, [10, 10], "cluster", used, reserved);
    const box = phone ? { w: 9, h: 4, up: 6 } : { w: 14, h: 7, up: 9 };
    picture.rect(x + pad, y - box.up, box.w, box.h, colors.box);
    picture.rect(x + pad, y - box.up, box.w, 1, colors.cap);
    const mast = x + tower + pad - 2;
    this.mast(mast, y - 2, phone ? 13 : 20);
    this.flag("cluster", mast, y - (phone ? 15 : 22));
  }

  private floors(n: number, building: Building, floors: Floor[]) {
    const { phone, pad, picture, colors, night } = this;
    const many = floors.length > 3;
    const width = phone ? 46 : 78;
    const height = phone ? (many ? 8 : 10) : many ? 13 : 16;
    const slab = phone ? (many ? 3 : 4) : many ? 5 : 6;
    const total = floors.length * (height + slab) + pad + this.base - 4;
    const house = this.house(this.center(n), width, total, building);
    const on = this.isOn(building);
    floors.forEach((floor, i) => {
      const x = house.x + pad;
      const y = house.y + pad + i * (height + slab);
      const inner = width - pad * 2;
      if (on && floor !== "off") this.window(x, y, inner, height, colors[floor]);
      else {
        picture.rect(x, y, inner, height, colors.off);
        for (let k = 0; k < height && !night; k++) {
          picture.rect(x + inner * 0.72 - k * 0.6, y + k, phone ? 3 : 5, 1, "#dfeaf0");
        }
      }
      picture.rect(x - 1, y + height, inner + 2, 1, colors.ledge);
      for (let k = 1; k < 3; k++) {
        picture.rect(x + Math.round((inner * k) / 3), y, 1, height, colors.wall[0]);
      }
      if (on && floor === "work") {
        const seat = [0.1, 0.72, 0.4, 0.1][i] ?? 0;
        this.worker(x + Math.round(inner * seat), y + height, phone ? 1 : 1.6);
      }
    });
    return house;
  }

  /** Someone at a desk, in front of a screen. */
  private worker(x: number, floor: number, size: number) {
    const color = this.colors.worker;
    const part = (left: number, up: number, width: number, height: number) => {
      this.picture.rect(x + left * size, floor - up * size, width * size, height, color);
    };
    part(0, 6, 2.6, 2.6 * size);
    part(-0.6, 3.4, 4, 3.4 * size);
    part(5, 2.4, 5, 1);
    part(6.4, 5, 3, 2.2 * size);
  }

  private drawMistral() {
    const { picture, lights, colors, data } = this;
    const center = this.center(1);
    const { y } = this.floors(1, "mistral", data.mistral);
    if (!this.isOn("mistral")) {
      this.roofLight("mistral", center, y);
      return;
    }
    // The sign: what the month has cost
    const size = 2;
    const width = (textWidth(data.spent) + 4) * size;
    const left = Math.round(center - width / 2);
    const top = y - 2 - 11 * size - (this.phone ? 1 : 3);
    picture.rect(left + 4 * size, top + 9 * size, 1, 9, colors.cap);
    picture.rect(left + width - 4 * size, top + 9 * size, 1, 9, colors.cap);
    picture.rect(left, top, width, 11 * size, colors.sign);
    picture.rect(left, top, width, 1, colors.cap);
    picture.text(data.spent, left + 2 * size + 1, top + 3 * size, "#fff1cf", size);
    lights.text(data.spent, left + 2 * size + 1, top + 3 * size, "#b08a50", size);
    this.flag("mistral", center, top - 3);
  }

  private drawAgents() {
    const { y } = this.floors(2, "agents", this.data.agents);
    this.roofLight("agents", this.center(2), y);
  }

  /** Two towers: storage, then memory. */
  private drawServer() {
    const { phone, pad, tower, halfTower, picture, colors, ground, data } = this;
    const center = this.center(3);
    const width = halfTower + pad * (phone ? 1.2 : 1.5);
    const apart = width / 2 + (phone ? 4 : 8);
    const inside = Math.round((width - halfTower) / 2);
    const height = tower + pad + this.base;
    const left = this.house(center - apart, width, height + (phone ? 10 : 18), "server");
    this.windows(left.x + inside, left.y + pad, [5, 10], "server", data.storage);
    const mast = left.x + inside + 3;
    this.mast(mast, left.y - 2, phone ? 9 : 14);
    this.flag("server", mast, left.y - (phone ? 11 : 16));
    const bridge = ground - (phone ? 24 : 38);
    picture.rect(center - 6, bridge, 16, phone ? 4 : 6, colors.wall[0]);
    picture.rect(center - 6, bridge, 16, 1, colors.cap);
    const right = this.house(center + apart, width, height, "server");
    this.windows(right.x + inside, right.y + pad, [5, 10], "server", data.memory);
  }

  private lamp(x: number) {
    const { picture, colors, ground } = this;
    const height = this.phone ? 15 : 22;
    x = Math.round(x);
    picture.rect(x, ground - height, 1, height, colors.post);
    picture.rect(x - 1, ground - height - 1, 3, 1, colors.post);
    if (this.night) this.shine(x - 1, ground - height, 3, 3, colors.lamp);
    else picture.rect(x - 1, ground - height, 3, 3, colors.lamp);
  }

  private drawStreet() {
    const { phone, pad, tower, halfTower, picture, ground, width } = this;
    const { tree } = this.colors;
    const side = phone ? 4 : 7;
    const floors = phone ? 23 : 39;
    const server = halfTower + pad * (phone ? 1.2 : 1.5) + (phone ? 4 : 8);
    const halves = [tower / 2 + pad, floors, floors, server];
    const half = (n: number) => halves[n] ?? 0;
    picture.seed(12);
    for (let n = 0; n < 3; n++) {
      const from = this.center(n) + half(n) + side;
      const to = this.center(n + 1) - half(n + 1);
      const room = to - from;
      const middle = (from + to) / 2;
      if (room > 60) {
        picture.tree(middle - room * 0.13, ground, Math.min(20, room * 0.24) - (n % 2) * 2, tree);
        this.lamp(middle + room * 0.24);
      } else picture.tree(middle, ground, Math.min(12, room * 0.42) - (n % 2), tree);
    }
    for (const way of [-1, 1]) {
      let x =
        way < 0
          ? this.center(0) - half(0) - (phone ? 13 : 26)
          : this.center(3) + half(3) + side + (phone ? 12 : 24);
      for (let k = 0; x > -20 && x < width + 20; k++) {
        if (k % 2) this.lamp(x);
        else picture.tree(x, ground, phone ? 11 : 24 - ((k / 2) % 3) * 4, tree);
        x += way * (k % 2 ? 58 : 34);
      }
    }
  }
}
