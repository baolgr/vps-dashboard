import { expect, it } from "vitest";
import { task } from "../test/state";
import { NO_PROJECT, partsOf, projectName, taskView } from "./mistral";

it.each([
  ["0.30", 30],
  ["0,07", 7],
  [" .3", 30],
  ["0.29", 29],
  ["0.01", 1],
  ["0.005", NaN],
  ["0.255", NaN],
  ["0", NaN],
  ["0.31", NaN],
  ["-0.1", NaN],
  ["", NaN],
  ["1e-1", NaN],
])("reads %j dollars, at most $0.30, as %d cents", (text, cents) => {
  expect(partsOf(text, 30, 100)).toBe(cents);
});

it.each([
  ["12", 12],
  ["30", 30],
  ["31", NaN],
  ["0", NaN],
  ["2.5", NaN],
])("reads %j minutes, at most 30, as %d", (text, minutes) => {
  expect(partsOf(text, 30)).toBe(minutes);
});

it("does not say that a check passed when there was no project to check", () => {
  const result = { kind: "patch" as const, files: 2, added: 9, removed: 0, words: 0 };
  expect(taskView(task({ result }), []).word).toBe("Check passed");
  expect(taskView(task({ result, project: NO_PROJECT }), []).word).toBe("Done");
  expect(projectName(NO_PROJECT)).toBe("None");
  expect(projectName("alpha")).toBe("alpha");
});

it("says the outcome in one word on Home, where the title needs the room", () => {
  const result = { kind: "patch" as const, files: 2, added: 9, removed: 0, words: 0 };
  expect(taskView(task({ result }), []).short).toBe("Passed");
  expect(taskView(task({ outcome: "rejected" }), []).short).toBe("Failed");
  expect(taskView(task({ state: "running", outcome: null }), []).short).toBe("Running");
});
