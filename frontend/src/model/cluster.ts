import type { Dashboard } from "../api/dashboard";
import type { AlertView, Campaign, ClusterData, Job } from "../api/types";
import { amount, num, some } from "../ui/format";

export const jobsIn = (data: ClusterData, state: Job["state"]) =>
  data.jobs.filter((job) => job.state === state);

/** The failed jobs, without then with the mark "seen" of the user, which the server keeps for every
 * device. A job whose alert is not known was not seen. */
export function failures(data: ClusterData, alerts: AlertView[]): { fresh: Job[]; seen: Job[] } {
  const marked = new Set(alerts.filter(({ seen }) => seen).map(({ link }) => link));
  const failed = jobsIn(data, "failed");
  const isSeen = ({ id }: Job) => marked.has(`cluster/${id}`);
  return { fresh: failed.filter((job) => !isSeen(job)), seen: failed.filter(isSeen) };
}

/** The last moment when a job or a budget could be read: its server, or its campaign, may not answer
 * since. */
export function lastNews(
  data: ClusterData,
  { host, campaign }: Pick<Job, "host" | "campaign">,
  now: number,
): number {
  const away = data.hosts.find(({ id }) => id === host);
  const unread = data.unread.find(({ name }) => name === campaign);
  return Math.min(away?.lost_at ?? now, unread?.since ?? now);
}

export const budgetNews = (data: ClusterData, { host, name }: Campaign, now: number) =>
  lastNews(data, { host, campaign: name }, now);

/** The hours of a campaign that has ended cannot be used any more. `used` is written with a "+"
 * when a part of it is old: hours are only added to it. */
export function totals(data: ClusterData, now: number) {
  const current = data.campaigns.filter(({ expires_at }) => expires_at > now);
  const sum = (key: "used" | "reserved" | "budget") =>
    current.reduce((total, campaign) => total + campaign[key], 0);
  const isOld = current.some((campaign) => budgetNews(data, campaign, Infinity) < Infinity);
  const [used, reserved, budget] = [sum("used"), sum("reserved"), sum("budget")];
  return { used, reserved, budget, words: `${amount(used)}${isOld ? "+" : ""} of ${num(budget)} GPU-h` };
}

export const percent = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);

/** What is used and reserved, when the user has asked to be told: their limit is in the settings. */
export function committed(alerts: AlertView[], campaign: Campaign): number | null {
  const { name, used, reserved, budget } = campaign;
  const isTold = alerts.some(({ id }) => id === `cluster:budget:${name}`);
  return isTold ? Math.round(percent(used + reserved, budget)) : null;
}

/** Why there is no budget to count. */
export function noBudget({ campaigns, unread }: ClusterData): Title {
  if (unread.length) return { short: "Unknown", long: "The budget cannot be read" };
  if (campaigns.length) return { short: "Ended", long: "Every budget has ended" };
  return { short: "No budget", long: "No budget yet" };
}

export const hostName = (data: ClusterData, id: string) =>
  data.hosts.find((host) => host.id === id)?.name ?? id;

/** Nobody knows whether these still run or wait. */
export const isLost = (data: ClusterData, job: Job) =>
  job.state !== "failed" && lastNews(data, job, Infinity) < Infinity;

/** The log of a running job grows, and its end can come a little after the job. */
export const logVersion = (d: Dashboard, job: Job | undefined) =>
  job && (job.state === "running" || d.now - job.at < 3600) ? String(d.cluster.at) : "";

/** `short` fits above a column of Home, `long` is the title of the page. */
export interface Title {
  short: string;
  long: string;
}

export function clusterTitle(data: ClusterData, alerts: AlertView[]): Title {
  const failed = failures(data, alerts).fresh.length;
  if (failed) return { short: `${num(failed)} failed`, long: `${some(failed, "job")} failed` };
  const { running, pending, lost } = data;
  if (running) return { short: `${num(running)} running`, long: `${some(running, "job")} running` };
  if (pending) return { short: `${num(pending)} pending`, long: `${some(pending, "job")} pending` };
  if (lost) return { short: `No news of ${num(lost)}`, long: `No news of ${some(lost, "job")}` };
  return { short: "No jobs", long: "No jobs" };
}
