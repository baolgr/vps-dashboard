/** A quiet VPS. Each test changes what it is about. */

import type { AlertView, Job, Settings, SourceView, State, Task } from "../api/types";

export const NOW = Date.UTC(2026, 11, 23, 17) / 1000; // 12:00 in Toronto
const MINUTE = 60;

const fresh = (data: unknown): SourceView => ({
  state: "fresh",
  error: null,
  data_at: NOW - 5,
  tag: JSON.stringify(data).length.toString(16),
  same: false,
  data,
});

export const job = (changes: Partial<Job> = {}): Job => ({
  id: "4812",
  name: "eval_s3",
  campaign: "scaling",
  host: "trillium",
  state: "failed",
  attempt: 2,
  max_attempts: null,
  gpus: 1,
  limit: 6 * 60 * MINUTE,
  at: NOW - 12 * MINUTE,
  ran: 72 * MINUTE,
  exit_code: "1",
  note: "out of memory",
  has_log: true,
  ...changes,
});

export const task = (changes: Partial<Task> = {}): Task => ({
  id: "c0055",
  title: "Keep the last point",
  kind: "Code",
  project: "notes",
  state: "finished",
  outcome: "validated",
  note: null,
  at: NOW - 60 * MINUTE,
  seconds: 380,
  model: "a-model",
  requests: 42,
  cost: 0.42,
  result: { kind: "text", files: 0, added: 0, removed: 0, words: 3 },
  ...changes,
});

export const alert = (changes: Partial<AlertView> = {}): AlertView => ({
  id: "cluster:failed:4812",
  domain: "cluster",
  level: "problem",
  title: "eval_s3 failed",
  link: "cluster/4812",
  group: "{} jobs of scaling failed",
  started: NOW - 12 * MINUTE,
  seen: false,
  ...changes,
});

interface Parts {
  jobs?: Job[];
  tasks?: Task[];
  alerts?: AlertView[];
  sources?: Record<string, SourceView>;
}

export const state = ({ jobs = [], tasks = [], alerts = [], sources = {} }: Parts = {}): State => ({
  now: NOW,
  alerts,
  settings: {
    commands: [{ name: "Space on the disk", text: "df -h /", runs: true }],
    keys: ["esc", "up", "down", "enter", "stop", "saved"],
    phone_text: 12,
    mac_text: 13,
    folder: "",
    hours: 12,
    storage: 80,
    memory: 90,
    budget: 80,
  },
  sources: {
    cluster: fresh({
      running: jobs.filter(({ state }) => state === "running").length,
      pending: jobs.filter(({ state }) => state === "pending").length,
      lost: 0,
      jobs,
      campaigns: [
        {
          name: "scaling",
          host: "trillium",
          budget: 70,
          used: 33,
          reserved: 9,
          expires_at: NOW + 20 * 24 * 60 * MINUTE,
        },
      ],
      hosts: [
        {
          id: "trillium",
          name: "Trillium",
          kind: "Slurm",
          state: "ok",
          since: NOW - 60 * MINUTE,
          lost_at: null,
          login: null,
          command: null,
        },
      ],
      unread: [],
    }),
    mistral: fresh({
      service_running: true,
      frozen: false,
      running: 0,
      waiting: 0,
      finished: tasks.length,
      tasks,
      months: [{ month: "2026-12", spent: 1.87 }],
    }),
    claude: fresh({ type: "Claude", sessions: [] }),
    codex: fresh({ type: "Codex", sessions: [] }),
    server: fresh({
      storage: 67,
      memory: 34,
      failed_units: [],
      backup: { last_run_ok: true, last_run_at: null, last_success_at: NOW - 9 * 60 * MINUTE },
      restart_since: null,
      updates: { packages: [], read_at: NOW - 60 * MINUTE, security_since: null, last_run: NOW - 60 * MINUTE },
    }),
    ...sources,
  },
});

/** This source has not answered for this many seconds: the server sends its last good data. */
export const silent = (since: number, data: unknown = null): SourceView => ({
  state: "stale",
  error: null,
  data_at: data === null ? null : NOW - since,
  tag: "0",
  same: false,
  data,
});

/** All that a budget says. */
export const SCALING: Settings = {
  name: "scaling",
  host: "trillium",
  expires: "2027-01-13",
  description: "",
  gpu_hours: 70,
  max_active_jobs: 36,
  max_attempts_per_task: 3,
  max_submits_per_hour: 40,
  max_time: "06:00:00",
  gpus_allowed: [1],
  scripts: ["scripts/run.sh"],
  env_allowed: "[A-Z_]+",
  gpu_option: "--gpus-per-node={n}",
  account: "def-me",
  partition: "",
  extra_args: [],
  root: "/scratch/me/scaling",
  snapshots: "code",
  logs: "logs",
  pull_roots: ["results"],
  pull_suffixes: [".json"],
  max_pull_mb: 200,
  max_push_mb: 20,
};
