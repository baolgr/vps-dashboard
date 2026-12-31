/** The end of each page: the age of what Home says, the search, the settings, and day, night, or as
 * the system. */

import { Fragment } from "preact";
import type { Dashboard, Reading } from "../api/dashboard";
import { chooseTheme } from "../app/control";
import { openPalette } from "../app/shortcuts";
import { theme, type Theme } from "../app/theme";
import { ago } from "./format";

/** Drawn as the city is, one square at a time. */
const HALF = [
  ".........",
  "...###...",
  "..###.#..",
  ".####..#.",
  ".####..#.",
  ".####..#.",
  "..###.#..",
  "...###...",
  ".........",
];
const SUN = [
  "....#....",
  ".#.....#.",
  "...###...",
  "..#####..",
  "#.#####.#",
  "..#####..",
  "...###...",
  ".#.....#.",
  "....#....",
];
const MOON = [
  ".........",
  "...##....",
  "..##.....",
  ".###.....",
  ".###.....",
  ".####..#.",
  "..#####..",
  "...###...",
  ".........",
];

const GEAR = [
  "...###...",
  ".#.###.#.",
  ".#######.",
  "###...###",
  "###...###",
  "###...###",
  ".#######.",
  ".#.###.#.",
  "...###...",
];

const LENS = [
  "..###....",
  ".#...#...",
  "#.....#..",
  "#.....#..",
  "#.....#..",
  ".#...#...",
  "..#####..",
  "......##.",
  ".......##",
];

const Pixels = ({ rows }: { rows: string[] }) => (
  <svg viewBox="0 0 9 9" width="18" height="18" shape-rendering="crispEdges" aria-hidden="true">
    <path
      fill="currentColor"
      d={rows
        .flatMap((row, y) => [...row].map((cell, x) => (cell === "#" ? `M${x} ${y}h1v1h-1z` : "")))
        .join("")}
    />
  </svg>
);

/** One press goes to the next one. */
const LOOKS: Record<Theme, { name: string; sign: string[]; next: Theme }> = {
  auto: { name: "Colours: as the system", sign: HALF, next: "light" },
  light: { name: "Colours: day", sign: SUN, next: "dark" },
  dark: { name: "Colours: night", sign: MOON, next: "auto" },
};

export function Foot({ d, isHome }: { d: Dashboard; isHome: boolean }) {
  const { name, sign, next } = LOOKS[theme()];
  return (
    <footer class="ft">
      {isHome && (
        <p class="fresh">
          {freshness(d).map((words, i) => (
            <Fragment key={i}>
              {i > 0 && " "}
              <span>{words}</span>
            </Fragment>
          ))}
        </p>
      )}
      <div class="tools">
        <button
          aria-label="Search"
          title="Search (⌘K)"
          onClick={() => {
            openPalette(true);
          }}
        >
          <Pixels rows={LENS} />
        </button>
        <a href="#settings" aria-label="Settings" title="Settings">
          <Pixels rows={GEAR} />
        </a>
        <button
          aria-label={name}
          title={name}
          onClick={() => {
            chooseTheme(next);
          }}
        >
          <Pixels rows={sign} />
        </button>
      </div>
    </footer>
  );
}

/** The clusters are read less often than the rest: their age is told apart. In parts, each kept on
 * one line when there is room for it. */
function freshness(d: Dashboard): string[] {
  const oldest = (readings: Reading<unknown>[]) => {
    const dates = readings.flatMap(({ state, at }) => (state === "fresh" && at ? [at] : []));
    return dates.length ? ago(Math.min(...dates), d.now) : null;
  };
  const near = oldest([d.server, d.mistral, ...Object.values(d.agents)]);
  const far = oldest([d.cluster]);
  if (d.offline) {
    const age = near ?? far;
    return [...(age ? [`Updated ${age}.`] : []), "The page tries again every 10 seconds"];
  }
  if (!near || !far || near === far) return near || far ? [`Updated ${near ?? far ?? ""}`] : [];
  return [`Updated ${near},`, `cluster ${far}`];
}
