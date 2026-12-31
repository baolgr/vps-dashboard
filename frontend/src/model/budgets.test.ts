import { expect, it } from "vitest";
import type { Settings } from "../api/types";
import {
  BLANK,
  draftOf,
  givesMore,
  hoursOf,
  longestJob,
  number,
  problems,
  settingsOf,
  toCheck,
} from "./budgets";

const SCALING: Settings = {
  ...BLANK,
  name: "scaling",
  host: "trillium",
  expires: "2027-01-13",
  gpu_hours: 70.5,
  gpus_allowed: [1, 4],
  scripts: ["slurm/train.sh", "slurm/eval.sh"],
  extra_args: ["--exclusive"],
  root: "/scratch/me/scaling",
};
const RULES = { taken: ["probes"], today: "2026-12-24" };

it("gives back the settings that were not touched", () => {
  expect(settingsOf(draftOf(SCALING))).toEqual(SCALING);
});

it.each([
  ["18.1", 18.1],
  ["18,1", 18.1],
  [" 40 ", 40],
  ["", NaN],
  ["ten", NaN],
  ["1,5", 1.5],
  ["0,125", 0.125],
  ["4,000", NaN],
  ["1e3", NaN],
  ["-5", NaN],
])("reads %j as %d", (text, value) => {
  expect(number(text)).toBe(value);
});

it("ignores empty lines and spaces in a list", () => {
  const draft = { ...draftOf(SCALING), scripts: "\n a.sh \n\nb.sh\n", gpus_allowed: "1 2,4" };
  expect(settingsOf(draft)).toMatchObject({ scripts: ["a.sh", "b.sh"], gpus_allowed: [1, 2, 4] });
});

it("accepts good settings", () => {
  expect(problems(SCALING, RULES)).toEqual({});
});

it.each<[keyof Settings, Partial<Settings>]>([
  ["name", { name: "Scaling" }],
  ["name", { name: "probes" }],
  ["name", { name: "a".repeat(25) }],
  ["expires", { expires: "2026-12-23" }],
  ["expires", { expires: "" }],
  ["gpu_hours", { gpu_hours: 0 }],
  ["gpu_hours", { gpu_hours: NaN }],
  ["max_active_jobs", { max_active_jobs: 1.5 }],
  ["max_time", { max_time: "6 h" }],
  ["scripts", { scripts: [] }],
  ["gpus_allowed", { gpus_allowed: [9] }],
  ["gpu_option", { gpu_option: "--gpus=1" }],
  ["root", { root: "scratch" }],
  ["logs", { logs: " " }],
])("says what is wrong with %s", (key, change) => {
  expect(Object.keys(problems({ ...SCALING, ...change }, RULES))).toEqual([key]);
});

it.each<Partial<Settings>>([
  { extra_args: ["--signal=B:USR1@300", "--exclude=ng[101-104]", "--constraint=a100&nvlink"] },
  { pull_suffixes: [".safetensors", ".PDF"] },
  { partition: "a,b" },
  { account: "def-x.y" },
  { gpu_option: "--gres=gpu:h100:{n}" },
])("does not refuse what the gateway accepts: %j", (change) => {
  expect(problems({ ...SCALING, ...change }, RULES)).toEqual({});
});

it("lets a budget that has ended keep its last day", () => {
  const ended = { ...SCALING, expires: "2026-12-12" };
  expect(problems(ended, { ...RULES, was: "2026-12-12" })).toEqual({});
  expect(Object.keys(problems(ended, { ...RULES, was: "2026-12-13" }))).toEqual(["expires"]);
});

it("only leaves to the first budget ever what nobody can guess", () => {
  const first = { ...BLANK, name: "first", expires: "2027-01-01", gpu_hours: 5 };
  expect(Object.keys(problems(first, RULES)).sort()).toEqual(["root", "scripts"]);
});

it.each<[string, Partial<Settings>, boolean]>([
  ["more hours", { gpu_hours: 71 }, true],
  ["a later day", { expires: "2027-01-14" }, true],
  ["another script", { scripts: ["slurm/other.sh"] }, true],
  ["other variables", { env_allowed: ".*" }, true],
  ["fewer hours", { gpu_hours: 60 }, false],
  ["an earlier day", { expires: "2027-01-01" }, false],
  ["another description", { description: "Runs" }, false],
])("%s: Face ID %#", (_, change, isMore) => {
  expect(givesMore(SCALING, { ...SCALING, ...change })).toBe(isMore);
});

it("always asks Face ID for a new budget", () => {
  expect(givesMore(null, SCALING)).toBe(true);
});

it.each<[keyof Settings, Settings[keyof Settings], string]>([
  ["max_time", "0", "As 06:00:00"],
  ["max_time", "06:75:00", "As 06:00:00"],
  ["gpu_hours", Infinity, "A number"],
  ["scripts", ["slurm/a.sh", "/etc/passwd"], "/etc/passwd: a path"],
  ["scripts", ["../a.sh"], "../a.sh: a path"],
  ["env_allowed", "^(FL_", "Not a valid pattern"],
  ["gpu_option", "--gpus-per-node={n} --mem=0", "As --gpus"],
  ["gpu_option", "gpus={n}", "As --gpus"],
  ["account", "my account", "Letters"],
  ["partition", "compute;ls", "Names"],
  ["scripts", ["-x.sh"], "-x.sh: a path"],
  ["gpu_option", "--gpus-per-task={n}", "As --gpus"],
  ["extra_args", ["--nodes=1", "-N 1"], "-N 1: as --nodes=1"],
  ["root", "/scratch/../etc", "A full path"],
  ["snapshots", "/snap", "A folder inside"],
  ["pull_roots", ["out put"], "out put: a folder"],
  ["pull_suffixes", [".csv", "json"], "json: as .csv"],
  ["max_pull_mb", 1.5, "A whole number"],
])("refuses %s = %j, as the gateway would", (key, value, words) => {
  const found = problems({ ...SCALING, [key]: value }, RULES);
  expect(Object.keys(found)).toEqual([key]);
  expect(found[key]).toContain(words);
});

it("leaves to the server a pattern that only Python knows", () => {
  expect(problems({ ...SCALING, env_allowed: "(?P<name>FL_.*)(?i:x" }, RULES)).toEqual({});
});

it.each([
  ["90", 1.5],
  ["06:00:00", 6],
  ["1-12:30:00", 36.5],
  ["6h", null],
  ["1-12", null],
])("reads the time %s", (text, hours) => {
  expect(hoursOf(text)).toBe(hours);
});

it("says when the longest job is over the limit", () => {
  expect(longestJob(SCALING)).toBeNull();
  const tight = { ...SCALING, gpu_hours: 20, max_time: "06:00:00", gpus_allowed: [0, 4, 8] };
  expect(longestJob(tight)).toEqual({ gpus: 4, hours: 24 });
});

it("asks the server again only for what it can refuse", () => {
  expect(toCheck(SCALING, SCALING)).toBeNull();
  expect(toCheck(SCALING, { ...SCALING, gpu_hours: 90, description: "x", expires: "2027-02-01" })).toBeNull();
  expect(toCheck(SCALING, { ...SCALING, scripts: ["b.sh"] })?.isTried).toBe(false);
  expect(toCheck(SCALING, { ...SCALING, account: "def-me" })?.isTried).toBe(true);
  expect(toCheck(SCALING, { ...SCALING, root: "/home/me/scaling" })?.isTried).toBe(true);
  expect(toCheck(null, SCALING)?.isTried).toBe(true);
});
