import { expect, it } from "vitest";
import { clock, date, weekday } from "./format";
import { ticks } from "./Plot";

it("puts the days at midnight, also when the clocks change", () => {
  const sunday = Date.UTC(2026, 10, 1, 17) / 1000; // the clocks went back that night in Toronto
  for (const days of [1, 3, 5]) {
    const to = sunday + days * 24 * 3600;
    const found = ticks(to - 7 * 24 * 3600, to, "Now");
    expect(found.length).toBeGreaterThan(2);
    for (const { at, words } of found) expect([clock(at), words]).toEqual(["00:00", weekday(at)]);
  }
  const spring = Date.UTC(2027, 2, 16, 17) / 1000;
  for (const { at } of ticks(spring - 7 * 24 * 3600, spring, "Now")) expect(clock(at)).toBe("00:00");
});

it("keeps the marks away from the words at the end, at any hour and on the narrowest phone", () => {
  const [curve, letter] = [232, 8]; // px
  const noon = Date.UTC(2026, 11, 25, 17) / 1000;
  for (const days of [1, 7, 30, 400]) {
    for (let hour = 0; hour < 48; hour++) {
      const to = noon + hour * 3600 + 1380;
      const from = to - days * 24 * 3600;
      for (const end of ["Now", days === 1 ? clock(to) : date(to)]) {
        const found = ticks(from, to, end);
        expect(found.length).toBeGreaterThan(1);
        for (const { at, words } of found) {
          const right = ((at - from) / (to - from)) * curve + (words.length / 2) * letter;
          expect(right).toBeLessThan(curve - end.length * letter);
        }
      }
    }
  }
});
