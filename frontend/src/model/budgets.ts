/** What a budget lets the agents do, and what a change of its settings means. */

import type { Settings } from "../api/types";

const NAME = /^[a-z][a-z0-9-]{0,23}$/;
const INSIDE = /^\w[\w./-]*$/;
const ROOT = /^\/[\w./-]+$/;
const SUFFIX = /^\.[A-Za-z0-9]{1,16}$/;
const ACCOUNT = /^[\w.-]*$/;
const PARTITION = /^[\w.,-]*$/;
/** Which ones are allowed is a longer story: the server says it. */
const OPTION = /^--[a-z][a-z0-9-]*(=[ -~]+)?$/;
const GPU_OPTION = /^--(gpus|gpus-per-node|gres)=([\w.-]+:){0,2}\{n\}$/;

/** For the very first budget, when there is nothing to copy. It lets the agents do little. */
export const BLANK: Settings = {
  name: "",
  host: "",
  expires: "",
  description: "",
  gpu_hours: 0,
  max_active_jobs: 4,
  max_attempts_per_task: 2,
  max_submits_per_hour: 10,
  max_time: "03:00:00",
  gpus_allowed: [1],
  scripts: [],
  env_allowed: "^$",
  gpu_option: "--gpus-per-node={n}",
  account: "",
  partition: "",
  extra_args: [],
  root: "",
  snapshots: "snapshots",
  logs: "logs",
  pull_roots: ["logs"],
  pull_suffixes: [".csv", ".json"],
  max_pull_mb: 50,
  max_push_mb: 50,
};

/** What is written in the form: numbers and lists are text until they are sent. */
export type Draft = Record<keyof Settings, string>;

const LISTS = ["scripts", "extra_args", "pull_roots", "pull_suffixes"] as const;
const NUMBERS = [
  "gpu_hours",
  "max_active_jobs",
  "max_attempts_per_task",
  "max_submits_per_hour",
  "max_pull_mb",
  "max_push_mb",
] as const;

export function draftOf(settings: Settings): Draft {
  const entries = Object.entries(settings).map(([key, value]) => {
    if (!Array.isArray(value)) return [key, String(value)];
    return [key, value.join(key === "gpus_allowed" ? ", " : "\n")];
  });
  return Object.fromEntries(entries) as Draft;
}

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** A comma is a decimal point on a French keyboard, but 1,000 is a thousand: better ask than save 1. */
export function number(text: string): number {
  const written = text.trim();
  if (!/^\d+([.,]\d+)?$/.test(written) || /^[1-9]\d{0,2},\d{3}$/.test(written)) return NaN;
  return Number(written.replace(",", "."));
}

export function settingsOf(draft: Draft): Settings {
  return {
    ...draft,
    ...(Object.fromEntries(LISTS.map((key) => [key, lines(draft[key])])) as Pick<
      Settings,
      (typeof LISTS)[number]
    >),
    ...(Object.fromEntries(NUMBERS.map((key) => [key, number(draft[key])])) as Pick<
      Settings,
      (typeof NUMBERS)[number]
    >),
    gpus_allowed: draft.gpus_allowed.split(/[\s,]+/).filter(Boolean).map(Number),
    name: draft.name.trim(),
  };
}

/** The hours of a time written as Slurm does: 90 (minutes), 06:00:00 or 1-12:00:00. */
export function hoursOf(time: string): number | null {
  const found = /^(?:(?:(\d+)-)?(\d+):([0-5]\d):([0-5]\d)|(\d+))$/.exec(time.trim());
  if (!found) return null;
  const parts = found.slice(1) as (string | undefined)[];
  const [days = 0, hours = 0, minutes = 0, seconds = 0, only = 0] = parts.map((part) => Number(part ?? 0));
  return days * 24 + hours + (minutes + only) / 60 + seconds / 3600;
}

const isInside = (path: string) => INSIDE.test(path) && !path.split("/").includes("..");

/** Python knows more than the browser: what it writes with "(?" is left to the server. */
function isPattern(text: string) {
  try {
    new RegExp(text);
    return true;
  } catch {
    return text.includes("(?");
  }
}

/** The first line that is wrong, and how to write it. */
const badLine = (lines: string[], isGood: (line: string) => boolean, how: string) => {
  const line = lines.find((text) => !isGood(text));
  return line === undefined ? "" : `${line}: ${how}`;
};

/** One sentence for each field that cannot be sent as it is, by the rules of the gateway. The server
 * checks everything again with the code of the gateway itself. */
export function problems(
  settings: Settings,
  { taken, today, was }: { taken: string[]; today: string; was?: string | undefined },
): Partial<Record<keyof Settings, string>> {
  const found: Partial<Record<keyof Settings, string>> = {};
  if (!NAME.test(settings.name)) found.name = "Small letters, digits and dashes, 24 at most";
  else if (taken.includes(settings.name)) found.name = "This name is already used";
  // A budget that has ended can keep its last day.
  if (!settings.expires || (settings.expires < today && settings.expires !== was)) {
    found.expires = "A day from today on";
  }
  for (const key of NUMBERS) {
    const value = settings[key];
    if (key === "gpu_hours" ? !(value > 0 && value < Infinity) : !(Number.isInteger(value) && value > 0)) {
      found[key] = key === "gpu_hours" ? "A number above 0, as 1500 or 2.5" : "A whole number above 0";
    }
  }
  if (!hoursOf(settings.max_time)) found.max_time = "As 06:00:00";
  const path = "a path inside the code, as slurm/train.sh";
  const scripts = settings.scripts.length
    ? badLine(settings.scripts, isInside, path)
    : "One script at least";
  if (scripts) found.scripts = scripts;
  if (!isPattern(settings.env_allowed)) found.env_allowed = "Not a valid pattern";
  const { gpus_allowed: gpus } = settings;
  if (!gpus.length || !gpus.every((count) => Number.isInteger(count) && count >= 0 && count <= 8)) {
    found.gpus_allowed = "Numbers from 0 to 8";
  }
  if (!GPU_OPTION.test(settings.gpu_option)) found.gpu_option = "As --gpus-per-node={n}";
  if (!ACCOUNT.test(settings.account)) found.account = "Letters, digits, _ . and - only";
  if (!PARTITION.test(settings.partition)) found.partition = "Names, with commas between them";
  const options = badLine(settings.extra_args, (line) => OPTION.test(line), "as --nodes=1");
  if (options) found.extra_args = options;
  if (!ROOT.test(settings.root) || settings.root.split("/").includes("..")) {
    found.root = "A full path, as /scratch/me/runs";
  }
  for (const key of ["snapshots", "logs"] as const) {
    if (!isInside(settings[key])) found[key] = "A folder inside, as logs";
  }
  const folders = badLine(settings.pull_roots, isInside, "a folder inside, as logs");
  if (folders) found.pull_roots = folders;
  const suffixes = badLine(settings.pull_suffixes, (line) => SUFFIX.test(line), "as .csv");
  if (suffixes) found.pull_suffixes = suffixes;
  return found;
}

/** Not a mistake, but the longest job would never start. */
export function longestJob({ max_time, gpus_allowed, gpu_hours }: Settings) {
  const gpus = Math.min(...gpus_allowed.filter((count) => count > 0));
  const hours = (hoursOf(max_time) ?? 0) * gpus;
  return hours < Infinity && hours > gpu_hours ? { gpus, hours } : null;
}

/** What the fields in front say. The rest is checked with the server before the budget is saved. */
const FRONT = new Set<string>(["name", "expires", "gpu_hours", "description"]);
/** What the compute server itself can refuse. */
const ITS_OWN = [
  "host",
  "account",
  "partition",
  "gpu_option",
  "gpus_allowed",
  "max_time",
  "extra_args",
  "root",
] as const;

/** `null`: only the front changed, or nothing. Else what to check again when it changes. */
export function toCheck(old: Settings | null, next: Settings) {
  const pick = (settings: Settings | null, keys: string[]) =>
    JSON.stringify(settings && keys.map((key) => settings[key as keyof Settings]));
  const keys = Object.keys(next).filter((key) => !FRONT.has(key));
  const what = pick(next, keys);
  if (what === pick(old, keys)) return null;
  return { what, isTried: pick(next, [...ITS_OWN]) !== pick(old, [...ITS_OWN]) };
}

/** Face ID is asked for what gives more to the agents. The server decides, this is only to say so. */
export function givesMore(old: Settings | null, next: Settings): boolean {
  if (!old || next.expires > old.expires) return true;
  return (Object.keys(next) as (keyof Settings)[]).some((key) => {
    if (key === "description" || key === "expires") return false;
    const [before, after] = [old[key], next[key]];
    if (typeof before === "number" && typeof after === "number") return after > before;
    return JSON.stringify(before) !== JSON.stringify(after);
  });
}
