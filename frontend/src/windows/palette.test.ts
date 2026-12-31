import { expect, it } from "vitest";
import { merge } from "../api/dashboard";
import { alert, job, state, task } from "../test/state";
import { found, things } from "./Palette";

const entry = (name: string, kind: string, more = "") => ({ name, kind, more });
const ALL = [
  entry("notes", "tmux", "bash, ~/projects"),
  entry("Space on the disk", "Command", "df -h /"),
  entry("Back up now", "Action"),
  entry("Server", "Page"),
  entry("Settings", "Page"),
];
const names = (text: string) => found(ALL, text).map(({ name }) => name);

it("finds each word anywhere, and puts the names that start with it first", () => {
  expect(names("")).toEqual(ALL.map(({ name }) => name));
  expect(names("s")[0]).toBe("Space on the disk");
  expect(names("df")).toEqual(["Space on the disk"]);
  expect(names("page se")).toEqual(["Server", "Settings"]);
  expect(names("SERV")).toEqual(["Server"]);
  expect(names("up now")).toEqual(["Back up now"]);
  expect(names("nothing like this")).toEqual([]);
});

it("finds a job by its number, a task that waits for the user, and a budget", () => {
  const review = alert({ id: "mistral:c0055", domain: "mistral", link: "mistral/c0055" });
  const d = merge(state({ jobs: [job()], tasks: [task()], alerts: [review] }), null);
  const kinds = (text: string) => found(things(d), text).map(({ name, kind }) => `${name}: ${kind}`);
  expect(kinds("4812")).toEqual(["eval_s3: Job, failed"]);
  expect(kinds("last point")).toEqual(["Keep the last point: Task, to review"]);
  expect(kinds("budget")).toEqual(["scaling: Budget"]);
});
