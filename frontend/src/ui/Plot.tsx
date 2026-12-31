/** One curve from 0 to 100 %. The title says the value under the pointer or the finger. */

import { useState } from "preact/hooks";
import { clock, date, month, weekday } from "./format";

const WIDTH = 400;
const HEIGHT = 158;
const HOUR = 3600;
const DAY = 24 * HOUR;
/** Of a mark under the curve, one letter in the width of the curve on the narrowest phone. */
const LETTER = 8 / 232;

interface Props {
  name: string;
  /** What the machine says now, or said last: more recent than the last point. */
  last: { value: number; at: number; words: string };
  /** The colour of this last value. */
  tone: string;
  /** `null`: the curve is on its way. */
  curve: { step: number; start: number; values: (number | null)[] } | null;
  /** Seconds shown, or `null` for everything. */
  span: number | null;
}

export function Plot({ name, last: now, tone, curve, span }: Props) {
  const [picked, setPicked] = useState<number | null>(null);
  const values = curve?.values ?? [];
  const first = curve && values.length ? curve.start : now.at - DAY;
  const from = span === null ? Math.min(first, now.at - HOUR) : now.at - span;
  const x = (at: number) => Math.max(0, Math.min(1, (at - from) / (now.at - from)));
  const y = (value: number) => HEIGHT - (value / 100) * HEIGHT;
  const time = (i: number) => Math.min(now.at, (curve?.start ?? 0) + (i + 0.5) * (curve?.step ?? 0));

  const points = values.flatMap((value, i) =>
    value !== null && time(i) >= from ? [{ i, value, at: time(i) }] : [],
  );
  points.push({ i: values.length, value: now.value, at: now.at });
  const highest = Math.max(...points.map(({ value }) => value));
  const lowest = Math.min(...points.map(({ value }) => value));

  // A gap in the measures is a gap in the curve.
  const pieces: (typeof points)[] = [];
  for (const point of points) {
    const piece = pieces.at(-1);
    const last = piece?.at(-1);
    if (piece && last && point.i - last.i <= 1) piece.push(point);
    else pieces.push([point]);
  }
  const lines = pieces.map((piece) => {
    const path = piece.map(({ at, value }) => `${(x(at) * WIDTH).toFixed(1)} ${y(value).toFixed(1)}`);
    const [start, end] = [piece[0]?.at ?? 0, piece.at(-1)?.at ?? 0];
    return {
      line: `M${path.join("L")}`,
      area: `M${path.join("L")}L${(x(end) * WIDTH).toFixed(1)} ${HEIGHT}L${(x(start) * WIDTH).toFixed(1)} ${HEIGHT}Z`,
    };
  });

  const point = picked === null ? null : (points[picked] ?? null);
  const shown = point ?? { value: now.value, at: now.at };
  const isNow = shown.at === now.at;
  const peak = highest > now.value + 1 ? `${now.words}, peak ${highest} %` : now.words;
  const last = now.at - from <= 1.5 * DAY ? clock(now.at) : date(now.at);
  const end = now.words === "now" ? "Now" : last;
  const pick = (event: PointerEvent) => {
    const box = (event.currentTarget as Element).getBoundingClientRect();
    const share = (event.clientX - box.left) / (box.width - 48);
    const at = from + share * (now.at - from);
    let nearest = 0;
    points.forEach((other, i) => {
      if (Math.abs(other.at - at) < Math.abs((points[nearest]?.at ?? 0) - at)) nearest = i;
    });
    setPicked(nearest);
  };
  const left = (at: number) => `calc((100% - 48px) * ${x(at).toFixed(4)})`;

  return (
    <div>
      <p class="val">
        {name} <b class={isNow ? tone : ""}>{shown.value} %</b>
        <small>{isNow ? peak : when(shown.at, now.at - from)}</small>
      </p>
      <div
        class="plot"
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => {
          setPicked(null);
        }}
      >
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${name}: ${now.words} ${now.value} %, highest ${highest} %, lowest ${lowest} %`}
        >
          {[0, 50, 100].map((level) => (
            <path key={level} d={`M0 ${y(level)}H${WIDTH}`} class="gd" />
          ))}
          {curve &&
            lines.map(({ line, area }, i) => (
              <g key={i}>
                <path d={area} class="ca" />
                <path d={line} class="cl" />
              </g>
            ))}
        </svg>
        {[0, 50, 100].map((level) => (
          <span key={level} style={`right:0;top:${y(level) - 8}px`}>
            {level} %
          </span>
        ))}
        {ticks(from, now.at, end).map(({ at, words }) => (
          <span key={at} style={`top:166px;left:${left(at)};transform:translateX(-50%)`}>
            {words}
          </span>
        ))}
        <span style="top:166px;right:48px">{end}</span>
        {point && <i class="vl" style={`left:${left(point.at)}`} />}
        <i class="pt" style={`left:${left(shown.at)};top:${y(shown.value)}px`} />
      </div>
    </div>
  );
}

function when(at: number, span: number): string {
  if (span <= 1.5 * DAY) return clock(at);
  return span <= 40 * DAY ? `${date(at)}, ${clock(at)}` : date(at);
}

/** Round times under the curve, away from its start and from the words at its end. */
export function ticks(from: number, to: number, end: string): { at: number; words: string }[] {
  const span = to - from;
  const isShort = span <= 1.5 * DAY;
  const words = isShort ? clock : span <= 10 * DAY ? weekday : span <= 75 * DAY ? date : month;
  const found: { at: number; words: string }[] = [];
  let at = Math.ceil(from / HOUR) * HOUR;
  if (isShort) {
    const every = Math.max(1, Math.round(span / HOUR / 4));
    for (; at < to; at += HOUR) {
      if (Number(clock(at).slice(0, 2)) % every === 0) found.push({ at, words: words(at) });
    }
  } else {
    while (clock(at) !== "00:00" && at < to) at += HOUR;
    while (at < to) {
      const last = found.at(-1);
      if (words !== month || last?.words !== words(at)) found.push({ at, words: words(at) });
      // The next midnight: the day of a clock change has 23 or 25 hours.
      at += DAY;
      const hour = Number(clock(at).slice(0, 2));
      at += hour > 12 ? (24 - hour) * HOUR : -hour * HOUR;
    }
    if (words === month) found.shift(); // that month had already started
  }
  const room = (mark: string) => span * (mark.length / 2 + 1 + end.length) * LETTER;
  const inside = found.filter(
    (tick) => tick.at - from > span * 0.05 && to - tick.at > room(tick.words),
  );
  const every = Math.ceil(inside.length / 4);
  return inside.filter((_, i) => i % every === 0);
}
