/** Every job ever sent, as History shows them. */

import type { PastJob } from "../api/types";

export type PeriodId = "week" | "month" | "all";

export interface Filter {
  host: string;
  campaign: string;
  period: PeriodId;
}

export const ANY = "";
const DAY = 24 * 3600;
export const PERIODS: { id: PeriodId; name: string; span: number }[] = [
  { id: "week", name: "7 d", span: 7 * DAY },
  { id: "month", name: "30 d", span: 30 * DAY },
  { id: "all", name: "All", span: Infinity },
];

/** Kept from one page to another. */
export const filter: Filter = { host: ANY, campaign: ANY, period: "month" };

/** The hours that a job has taken from its budget. */
export const gpuHours = ({ ran, gpus }: PastJob) => (ran * gpus) / 3600;

/** A job counts from its end: one that still runs is always there. */
export const jobsShown = (jobs: PastJob[], { host, campaign, period }: Filter, now: number) => {
  const length = PERIODS.find(({ id }) => id === period)?.span ?? Infinity;
  return jobs.filter(
    (job) =>
      (!host || job.host === host) &&
      (!campaign || job.campaign === campaign) &&
      (job.ended ?? now) > now - length,
  );
};

/** The budgets of the chosen server, by name. */
export const campaignsOf = (jobs: PastJob[], host: string) =>
  [...new Set(jobs.filter((job) => !host || job.host === host).map(({ campaign }) => campaign))].sort();

/** The hours of each budget, the largest first. */
export function hoursByBudget(jobs: PastJob[]): { name: string; value: number }[] {
  const hours = new Map<string, number>();
  for (const job of jobs) hours.set(job.campaign, (hours.get(job.campaign) ?? 0) + gpuHours(job));
  return [...hours].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}
