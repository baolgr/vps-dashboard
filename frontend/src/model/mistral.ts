import type { Dashboard } from "../api/dashboard";
import type { AlertView, MistralData, Task } from "../api/types";
import { some } from "../ui/format";
import { number } from "./budgets";
import type { Title } from "./cluster";

/** you: to review. */
export type Step = "you" | "work" | "wait" | "idle";

export interface TaskView extends Task {
  step: Step;
  word: string;
  /** On Home, where the title needs the room. */
  short: string;
  bad: boolean;
}

const ORDER: Step[] = ["you", "work", "wait", "idle"];

const WORDS = {
  validated: "Done",
  inconclusive: "Inconclusive",
  rejected: "Check failed",
  error: "Error",
  stopped: "Stopped",
};

/** Stands for none in the queue: an empty folder. */
export const NO_PROJECT = "no-project";

export const projectName = (id: string) => (id === NO_PROJECT ? "None" : id);

/** What is typed, in whole parts of its unit: cents of a dollar. NaN when it is not from one part to `most`. */
export function partsOf(text: string, most: number, parts = 1): number {
  const value = number(text.trim().replace(/^[.,]/, "0.")) * parts;
  const whole = Math.round(value);
  return Math.abs(value - whole) < 1e-6 && whole >= 1 && whole <= most ? whole : NaN;
}

/** A task is to review as long as its alert is not marked as seen. */
export function taskView(task: Task, alerts: AlertView[]): TaskView {
  const asks = alerts.some(({ link, seen }) => !seen && link === `mistral/${task.id}`);
  const bad = task.outcome === "rejected" || task.outcome === "error";
  if (task.state !== "finished") {
    const [step, word] = task.state === "running" ? (["work", "Running"] as const) : (["wait", "Waiting"] as const);
    return { ...task, step, word, short: word, bad };
  }
  const isPatch = task.result?.kind === "patch" && task.project !== NO_PROJECT;
  const checked = task.outcome === "validated" && isPatch;
  const word = checked ? "Check passed" : task.outcome ? WORDS[task.outcome] : "Done";
  const short = checked ? "Passed" : task.outcome === "rejected" ? "Failed" : word;
  return { ...task, step: asks ? "you" : "idle", word, short, bad };
}

/** The last tasks, and the older ones when the page has asked for them. */
export function tasksOf(d: Dashboard, older: Task[] | null): Task[] {
  const last = d.mistral.data?.tasks ?? [];
  const known = new Set(last.map(({ id }) => id));
  // They were read once: one that ran then has ended since, or it would be among the last.
  const isOlder = ({ id, state }: Task) => !known.has(id) && state === "finished";
  return [...last, ...(older ?? []).filter(isOlder)];
}

/** What waits for the user first, then the newest. */
export const taskViews = (tasks: Task[], alerts: AlertView[]): TaskView[] =>
  tasks
    .map((task) => taskView(task, alerts))
    .sort((a, b) => ORDER.indexOf(a.step) - ORDER.indexOf(b.step) || b.at - a.at);

export const tasksIn = (tasks: TaskView[], step: Step) =>
  tasks.filter((task) => task.step === step);

export function mistralTitle(data: MistralData, tasks: TaskView[]): Title {
  const review = tasksIn(tasks, "you").length;
  if (review) return { short: `${review} to review`, long: `${some(review, "task")} to review` };
  if (!data.service_running) return { short: "Not running", long: "Service not running" };
  if (data.frozen) return { short: "On hold", long: "Tasks are on hold" };
  const { running, waiting } = data;
  if (running) return { short: `${running} running`, long: `${some(running, "task")} running` };
  if (waiting) return { short: `${waiting} waiting`, long: `${some(waiting, "task")} waiting` };
  return { short: "Nothing to review", long: "Nothing to review" };
}

export const spentThisMonth = (data: MistralData) => data.months[0]?.spent ?? 0;
