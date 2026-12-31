/** What each confirmation says. */

import { run } from "../api/control";
import type { Dashboard } from "../api/dashboard";
import type { Job } from "../api/types";
import type { Confirm } from "../app/control";
import { sessions } from "../model/agents";
import type { TaskView } from "../model/mistral";
import { exactly, num, some } from "../ui/format";

const confirm = (window: Omit<Confirm, "kind">): Confirm => ({ kind: "confirm", ...window });

export const cancelJob = (job: Job, now: number) => {
  const isRunning = job.state === "running";
  return confirm({
    title: `Cancel ${job.name}?`,
    text: isRunning
      ? `It has run for ${exactly(Math.max(0, now - job.at))}. What it has not saved is lost.`
      : "It has not started yet. It leaves the queue.",
    button: "Cancel the job",
    keep: "Keep it",
    isGrave: true,
    send: () => run("job.cancel", { campaign: job.campaign, jobs: [job.id] }),
    done: `${job.name} cancelled`,
    mark: [job.id, "cancelled"],
  });
};

/** Before a budget is deleted. */
export const cancelAll = (campaign: string, jobs: Job[]) => {
  const count = (state: Job["state"]) => jobs.filter((job) => job.state === state).length;
  const parts = [
    count("running") && `${num(count("running"))} running`,
    count("pending") && `${num(count("pending"))} pending`,
  ].filter(Boolean);
  return confirm({
    title: `${some(jobs.length, "job")} still ${jobs.length === 1 ? "uses" : "use"} ${campaign}`,
    text: `${parts.join(" and ")}. The budget can be deleted once they are over. If you cancel them, what they have not saved is lost.`,
    button: `Cancel ${some(jobs.length, "job")}`,
    keep: "Let them end",
    isGrave: true,
    send: () => run("job.cancel", { campaign, jobs: jobs.map(({ id }) => id) }),
    done: `${some(jobs.length, "job")} cancelled`,
  });
};

export const deleteBudget = (name: string) =>
  confirm({
    title: `Delete the budget ${name}?`,
    text: "The agents cannot send jobs with it any more. Its jobs stay in History, and its files stay on the compute server.",
    button: "Delete it",
    keep: "Keep it",
    isGrave: true,
    send: () => run("budget.delete", { name }),
    done: `Budget ${name} deleted`,
  });

export const stopTask = (task: TaskView) =>
  confirm({
    title: "Stop this task?",
    text: `${task.title}. What it has already cost stays spent.`,
    button: "Stop the task",
    keep: "Let it go on",
    isGrave: true,
    send: () => run("mistral.stop", { task: task.id }),
    done: "Task stopped",
    mark: [task.id, "stopping"],
  });

export const pauseMistral = (running: number) =>
  confirm({
    title: "Pause Mistral?",
    text: running
      ? `${some(running, "task")} running will stop. No other task starts and nothing is spent until you let it start again.`
      : "No task starts and nothing is spent until you let it start again.",
    button: "Pause",
    keep: "Not now",
    send: () => run("mistral.pause", {}),
    done: "Mistral is paused",
  });

export const resumeMistral = () =>
  confirm({
    title: "Let Mistral start again?",
    text: "New tasks can start and spend, inside the usual limits.",
    button: "Start again",
    keep: "Not now",
    send: () => run("mistral.resume", {}),
    done: "Mistral can work again",
  });

export const startService = (name: string) =>
  confirm({
    title: "Start this service again?",
    text: `${name} is down. If it falls again at once, its journal says why.`,
    button: "Start it again",
    keep: "Not now",
    send: () => run("service.start", { name }),
    done: `${name} started again`,
    mark: [name, "starting"],
  });

/** What the restart cuts, by name, so that nothing is lost by surprise. */
export function restartServer(d: Dashboard): Confirm {
  const isAtWork = (state: string) => state === "working" || state === "waiting" || state === "open";
  const agents = sessions(d).filter(({ was }) => isAtWork(was));
  const names = agents.map(({ type, name }) => (name === type ? type : `${type}, ${name}`));
  const tasks = d.mistral.data?.running ?? 0;
  const jobs = d.cluster.data?.running ?? 0;
  return confirm({
    title: "Restart the server?",
    text: "It comes back in about 2 minutes. You will have to log in again on each compute server.",
    stops: [
      ...(names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} more sessions`] : names),
      ...(tasks ? [`${some(tasks, "task")} of Mistral`] : []),
      "Every terminal",
    ],
    goes: [jobs ? `${some(jobs, "job")} on the compute servers` : "The jobs on the compute servers"],
    button: "Restart",
    keep: "Not now",
    isGrave: true,
    isSigned: true,
    send: (challenge) => run("server.restart", {}, challenge),
    done: "The server restarts",
  });
}
