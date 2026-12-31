import { expect, it } from "vitest";
import { NOW } from "../test/state";
import * as format from "./format";

const HOUR = 3600;

it("writes a duration with one unit, or with its minutes", () => {
  expect([0, 59, 60, 3599, HOUR, 25 * HOUR].map(format.span)).toEqual([
    "0 s",
    "59 s",
    "1 min",
    "59 min",
    "1 h",
    "1 d",
  ]);
  expect([72 * 60, 6 * HOUR, HOUR + 300].map(format.exactly)).toEqual(["1 h 12", "6 h", "1 h 05"]);
});

it("writes a date as it is said, in the time of Toronto", () => {
  const said = (ago: number) => format.ago(NOW - ago, NOW);
  expect([5, 720, 23 * HOUR, 25 * HOUR, 60 * HOUR].map(said)).toEqual([
    "just now",
    "12 min ago",
    "23 h ago",
    "yesterday",
    "Dec 21",
  ]);
  expect(format.moment(NOW - 13 * HOUR, NOW)).toBe("Yesterday, 23:00");
  expect(format.moment(NOW - 12 * HOUR, NOW)).toBe("Today, 00:00");
});

it("does not call today the same day of another year", () => {
  expect(format.day(NOW - 365 * 24 * HOUR, NOW)).toBe("Dec 23");
});

it("counts the hours of a late backup up to three days", () => {
  expect(format.hoursAgo(NOW - 31 * HOUR, NOW)).toBe("31 h ago");
  expect(format.hoursAgo(NOW - 80 * HOUR, NOW)).toBe("Dec 20");
});

it("names a month, with its year when it is another one", () => {
  expect(format.monthName("2026-12", NOW)).toBe("December");
  expect(format.monthName("2025-12", NOW)).toBe("December 2025");
});

it("keeps a decimal for small amounts only", () => {
  expect([0, 0.04, 9.94, 9.96, 1086.4].map(format.amount)).toEqual(["0", "0", "9.9", "10", "1,086"]);
  expect(format.usd(1234.5)).toBe("$1,234.50");
});

it("lists names", () => {
  expect(format.listed(["Nibi"])).toBe("Nibi");
  expect(format.listed(["Nibi", "Mistral"])).toBe("Nibi and Mistral");
  expect(format.listed(["Nibi", "Mistral", "Claude"])).toBe("Nibi, Mistral and Claude");
  expect(format.listed(["a", "b", "c", "d"])).toBe("4 sources");
});
