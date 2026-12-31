import { expect, it } from "vitest";
import type { PastJob } from "../api/types";
import { campaignsOf, gpuHours, hoursByBudget, jobsShown, type Filter } from "./jobs";

const DAY = 24 * 3600;
const NOW = 100 * DAY;
const job = (id: string, more: Partial<PastJob>): PastJob => ({
  id,
  name: id,
  campaign: "scaling",
  host: "trillium",
  state: "completed",
  note: null,
  exit_code: "0:0",
  attempt: 1,
  gpus: 1,
  limit: 6 * 3600,
  sent: NOW - 40 * DAY,
  ended: NOW - 2 * DAY,
  ran: 3600,
  ...more,
});
const JOBS = [
  job("running", { state: "running", ended: null }),
  job("recent", { gpus: 4, ran: 5400 }),
  job("probe", { campaign: "probes", host: "rorqual", ended: NOW - 10 * DAY }),
  job("old", { campaign: "first", host: "rorqual", ended: NOW - 60 * DAY }),
];
const ALL: Filter = { host: "", campaign: "", period: "all" };
const ids = (filter: Partial<Filter>) =>
  jobsShown(JOBS, { ...ALL, ...filter }, NOW).map(({ id }) => id);

it.each<[Partial<Filter>, string[]]>([
  [{}, ["running", "recent", "probe", "old"]],
  [{ period: "month" }, ["running", "recent", "probe"]],
  [{ period: "week" }, ["running", "recent"]],
  [{ host: "rorqual" }, ["probe", "old"]],
  [{ campaign: "scaling" }, ["running", "recent"]],
  [{ host: "rorqual", campaign: "scaling" }, []],
])("shows the jobs of %j", (filter, expected) => {
  expect(ids(filter)).toEqual(expected);
});

it("counts the GPUs in the hours", () => {
  expect(gpuHours(job("a", { gpus: 4, ran: 5400 }))).toBe(6);
});

it("puts the budget that used the most first", () => {
  expect(hoursByBudget(JOBS)).toEqual([
    { name: "scaling", value: 7 },
    { name: "probes", value: 1 },
    { name: "first", value: 1 },
  ]);
});

it("only offers the budgets of the chosen server", () => {
  expect(campaignsOf(JOBS, "rorqual")).toEqual(["first", "probes"]);
  expect(campaignsOf(JOBS, "")).toEqual(["first", "probes", "scaling"]);
});
