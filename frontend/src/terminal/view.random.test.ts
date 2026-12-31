/** Sequences drawn at random, always the same ones: lines that arrive, a keyboard that opens and
 * closes, a server that answers late, a finger that reads higher, another device that has the terminal. */

import { afterEach, expect, it, vi } from "vitest";
import { lines, openView } from "../test/screen";
import type { Size } from "./screen";

const RUNS = 40;
/** Milliseconds between two pictures. */
const PICTURE = 16;
const LATE = [10, 50, 200, 500];
const PAUSES = [16, 48, 200, 800];

/** Always the same numbers for the same seed. */
function numbers(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const below = (end: number) => Math.floor(next() * end);
  return { below, oneOf: <T>(list: T[]) => list[below(list.length)] as T };
}

async function play(how: Parameters<typeof openView>[0], heights: number[], seed: number) {
  const { below, oneOf } = numbers(seed);
  const opening = openView({ ...how, kept: 100_000, height: heights[0] ?? 0 });
  await vi.advanceTimersByTimeAsync(200);
  const shown = await opening;
  const { view, screen, box, sent } = shown;
  /** What was done, to be read when something is wrong. */
  const story: string[] = [];
  const wrong: string[] = [];
  const coming: { at: number; name: string; act: () => void }[] = [];
  let now = 0;
  let late = 50;
  let heard = sent.length;
  let isElsewhere = false;
  const isShared = below(2) > 0; // with another device
  /** The first line of who reads higher. No text: the server has not given it back yet. */
  let read: { first: number; text: string } | null = null;

  const isLowest = () => box.scrollTop >= shown.most() - view.grid.height / 2;
  let isHeld = false;
  let isResized = false; // the first lines go up with the keyboard, even under a finger
  const send = (name: string, act: () => void) => {
    coming.push({ at: Math.max(now + late, coming.at(-1)?.at ?? 0), name, act });
  };
  const give = (size: Size) => {
    send(`given ${size.rows}`, () => {
      screen.fit(size);
    });
  };
  const print = (count: number, from: number) => {
    const bytes = new TextEncoder().encode(lines(count, from));
    send(`${count} lines`, () => {
      screen.read(bytes);
    });
  };
  const wait = (time: number) => {
    for (const end = now + time; now < end; now += PICTURE) {
      for (const one of sent.slice(heard) as (Record<string, unknown> & Size)[]) {
        if (one["do"] === "size" && !isElsewhere) give({ columns: one.columns, rows: one.rows });
      }
      heard = sent.length;
      if (coming[0] && coming[0].at <= now) {
        const { name, act } = coming.shift() as (typeof coming)[0];
        story.push(name);
        act();
      }
      shown.told();
      const { first } = view;
      vi.advanceTimersByTime(PICTURE);
      if (isLowest()) read = null;
      // The end goes up and down with the keyboard, or with the lines that another device wants.
      if (isHeld && !isShared && !isResized && Math.abs(view.first - first) > 0.1) {
        wrong.push(`${view.first - first} lines under a finger`);
      }
      if (document.querySelectorAll(".older").length > 1) wrong.push("older lines twice");
    }
  };

  print(below(90), 1);
  wait(200);
  for (let step = 6 + below(10); step > 0; step--) {
    // Two times out of ten, a finger that does not move.
    if (below(10) < 2) {
      isHeld = !isHeld;
      story.push(isHeld ? "a finger" : "no finger");
      view.hold(isHeld);
    }
    late = oneOf(LATE);
    const what = below(100);
    if (what < 35) print(below(12), 1000 + step * 100);
    else if (what < 70) {
      shown.room.height = oneOf(heights);
      isResized = true;
      story.push(`box ${shown.room.height}`);
      const before = view.first;
      view.settle();
      view.showOlder(view.first - before);
      setTimeout(() => {
        view.arrived();
      }, 340);
    } else if (what < 85) {
      const by = below(400);
      story.push(`up ${by}`);
      shown.room.top -= by;
      shown.told();
      vi.advanceTimersByTime(PICTURE);
      now += PICTURE;
      read = isLowest() ? null : { first: view.first, text: shown.firstLine() };
    } else if (isShared) {
      isElsewhere = !isElsewhere;
      story.push(isElsewhere ? "another device" : "this device");
      const { columns, rows } = view.fits();
      give({ columns, rows: isElsewhere ? oneOf([14, 24, 36, 60]) : rows });
    }
    wait(PICTURE);
    isResized = false;
    wait(oneOf(PAUSES));
  }
  view.hold(false);
  isHeld = false;
  wait(2000);

  const { scroll, rows } = screen.terminal;
  const place = shown.placeOf();
  if (read !== null) {
    const text = shown.firstLine();
    if (Math.abs(view.first - read.first) > 0.1 || (read.text && text !== read.text)) {
      wrong.push(`${read.first} "${read.text}" was read, and now ${view.first} "${text}"`);
    }
  } else if (!isLowest()) wrong.push("the end is not followed any more");
  else {
    if (scroll.above !== scroll.total - rows) wrong.push("not the last lines");
    if (place < -0.1 || place + 1 > box.clientHeight / view.grid.height) wrong.push(`cursor at ${place}`);
  }
  if (view.first < -0.1) wrong.push("empty lines at the top");
  if (shown.older()) wrong.push("older lines stay");
  shown.free();
  return wrong.length ? [`${seed}: ${[...new Set(wrong)].join(", ")} (${story.join("; ")})`] : [];
}

afterEach(() => {
  vi.useRealTimers();
});

it.each([
  ["an iPhone", { ratio: 3, size: 12, width: 393 }, [520, 250, 214, 306, 700]],
  ["an iPhone on its side", { ratio: 3, size: 12, width: 852 }, [188, 54, 76, 245]],
  ["an iPhone with larger letters", { ratio: 3, size: 13, width: 393 }, [520, 250, 214, 306, 700]],
  ["a Mac", { ratio: 2, size: 13, width: 900 }, [706, 640, 300, 812]],
  ["another screen", { ratio: 1, size: 13, width: 900 }, [706, 640, 300, 812]],
])("keeps the last line, or what is read, on %s", async (_, how, heights) => {
  (await openView(how)).free(); // the engine starts
  vi.useFakeTimers();
  const wrong: string[] = [];
  for (let run = 0; run < RUNS; run++) wrong.push(...(await play(how, heights, run * 7919 + 13)));
  expect(wrong).toEqual([]);
}, 30_000);
