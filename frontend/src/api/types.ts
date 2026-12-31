// Made by `make types` from the types of the backend. Do not edit.

export interface State {
  now: number;
  sources: Record<string, SourceView>;
  alerts: AlertView[];
  settings: Preferences;
}

export interface SourceView {
  state: SourceState;
  error: string | null;
  data_at: number | null;
  tag: string;
  same: boolean;
  data: unknown;
}

export type SourceState = "fresh" | "stale" | "failed" | "missing" | "invalid";

export interface AlertView {
  id: string;
  domain: string;
  level: Level;
  title: string;
  link: string;
  group: string;
  started: number;
  seen: boolean;
}

export type Level = "problem" | "action";

export interface Preferences {
  commands: Saved[];
  keys: Key[];
  phone_text: number;
  mac_text: number;
  folder: string;
  hours: number;
  storage: number;
  memory: number;
  budget: number;
}

export interface Saved {
  name: string;
  text: string;
  runs: boolean;
}

export type Key = "esc" | "tab" | "ctrl" | "up" | "down" | "left" | "right" | "enter" | "stop" | "quit" | "clear" | "search" | "pause" | "page-up" | "page-down" | "home" | "end" | "slash" | "pipe" | "tilde" | "dash" | "saved";

export interface History {
  past: Past[];
  actions: Action[];
}

export interface Past {
  id: string;
  domain: string;
  level: Level;
  title: string;
  link: string;
  group: string;
  started: number;
  ended: number;
  done: string;
}

export interface Action {
  at: number;
  domain: string;
  title: string;
  link: string;
  error: string | null;
}

export interface ClusterData {
  running: number;
  pending: number;
  lost: number;
  jobs: Job[];
  campaigns: Campaign[];
  hosts: Host[];
  unread: Unread[];
}

export interface Job {
  id: string;
  name: string;
  campaign: string;
  host: string;
  state: JobState;
  attempt: number;
  max_attempts: number | null;
  gpus: number;
  limit: number;
  at: number;
  ran: number | null;
  exit_code: string | null;
  note: string | null;
  has_log: boolean;
}

export type JobState = "failed" | "running" | "pending";

export interface Campaign {
  name: string;
  host: string;
  budget: number;
  used: number;
  reserved: number;
  expires_at: number;
}

export interface Host {
  id: string;
  name: string;
  kind: string;
  state: HostState;
  since: number;
  lost_at: number | null;
  login: string | null;
  command: string | null;
}

export type HostState = "ok" | "expired" | "silent";

export interface Unread {
  name: string;
  since: number;
}

export interface PastJob {
  id: string;
  name: string;
  campaign: string;
  host: string;
  state: PastState;
  note: string | null;
  exit_code: string | null;
  attempt: number;
  gpus: number;
  limit: number;
  sent: number;
  ended: number | null;
  ran: number;
}

export type PastState = "completed" | "failed" | "cancelled" | "running" | "pending";

export interface Budgets {
  hosts: HostName[];
  settings: Settings[];
  deleted: Settings[];
}

export interface HostName {
  id: string;
  name: string;
}

export interface Settings {
  name: string;
  host: string;
  expires: string;
  description: string;
  gpu_hours: number;
  max_active_jobs: number;
  max_attempts_per_task: number;
  max_submits_per_hour: number;
  max_time: string;
  gpus_allowed: number[];
  scripts: string[];
  env_allowed: string;
  gpu_option: string;
  account: string;
  partition: string;
  extra_args: string[];
  root: string;
  snapshots: string;
  logs: string;
  pull_roots: string[];
  pull_suffixes: string[];
  max_pull_mb: number;
  max_push_mb: number;
}

export interface Check {
  wrong: Record<string, string>;
  refusal: string | null;
  was_tried: boolean;
}

export interface MistralData {
  service_running: boolean;
  frozen: boolean;
  running: number;
  waiting: number;
  finished: number;
  tasks: Task[];
  months: Month[];
}

export interface Task {
  id: string;
  title: string;
  kind: string;
  project: string;
  state: TaskState;
  outcome: Outcome | null;
  note: string | null;
  at: number;
  seconds: number | null;
  model: string | null;
  requests: number | null;
  cost: number | null;
  result: Result | null;
}

export type TaskState = "running" | "waiting" | "finished";

export type Outcome = "validated" | "inconclusive" | "rejected" | "error" | "stopped";

export interface Result {
  kind: "patch" | "text";
  files: number;
  added: number;
  removed: number;
  words: number;
}

export interface Month {
  month: string;
  spent: number;
}

export interface Offer {
  projects: string[];
  roles: Role[];
  max_cents: number;
  max_minutes: number;
}

export interface Role {
  id: string;
  model: string;
}

export interface AgentData {
  type: string;
  sessions: Session[];
}

export interface Session {
  id: string;
  name: string;
  state: SessionState;
  since: number | null;
  folder: string;
  process: number;
  background: boolean;
}

export type SessionState = "waiting" | "working" | "open" | "idle" | "closed";

export interface ServerData {
  storage: number;
  storage_full: boolean;
  memory: number;
  memory_since: number | null;
  failed_units: Unit[];
  backup: Backup;
  restart_since: number | null;
  updates: Updates | null;
}

export interface Unit {
  name: string;
  since: number | null;
}

export interface Backup {
  last_run_ok: boolean | null;
  last_run_at: number | null;
  last_success_at: number | null;
}

export interface Updates {
  packages: Package[];
  read_at: number;
  security_since: number | null;
  last_run: number | null;
}

export interface Package {
  name: string;
  old: string | null;
  new: string;
  security: boolean;
}

export interface Usage {
  day: Curve;
  week: Curve;
  month: Curve;
  all: Curve;
}

export interface Curve {
  step: number;
  start: number;
  storage: (number | null)[];
  memory: (number | null)[];
}

export interface Order {
  command: string;
  proof: Proof | null;
}

export interface Proof {
  id: string;
  client: string;
  authenticator: string;
  signature: string;
}

export interface Answer {
  ok: boolean;
  error: string | null;
  data: unknown;
}

export interface Challenge {
  number: string;
  passkeys: string[];
}

export interface Access {
  passkeys: Known[];
  passes: Opened[];
}

export interface Known {
  id: string;
  added: number;
}

export interface Opened {
  device: string;
  since: number;
  until: number;
}

export interface Unlocked {
  secret: string;
  until: number;
}

export interface ShowPass {
  do: "pass";
  secret: string;
}

export interface Replace {
  do: "replace";
  page: string;
}

export interface Start {
  do: "start";
  ask: number;
  account: string;
  folder: string;
  tmux: "no" | "new" | "open";
  name: string;
  columns: number;
  rows: number;
}

export interface Watch {
  do: "watch";
  id: number;
  place: number;
  wanted: number;
  columns: number;
  rows: number;
}

export interface Leave {
  do: "leave";
  id: number;
}

export interface Resize {
  do: "size";
  id: number;
  columns: number;
  rows: number;
}

export interface Drawn {
  do: "drawn";
  id: number;
  place: number;
}

export interface Rename {
  do: "rename";
  ask: number;
  id: number | string;
  name: string;
}

export interface End {
  do: "end";
  ask: number;
  id: number | string;
}

export type Act = Replace | Start | Watch | Leave | Resize | Drawn | Rename | End;

export interface Write {
  do: "write";
  ask: number;
  id: number;
  text: string;
  runs: boolean;
  to: Reader;
}

export type Reader = "shell" | "agent" | "password" | "anyone";

export interface Listing {
  do: "list";
}

export interface Commands {
  do: "past";
  ask: number;
  account: string;
}

export interface Capture {
  do: "text";
  ask: number;
  id: string;
}

export interface Picture {
  do: "picture";
  ask: number;
  account: string;
  kind: "jpg" | "png";
}

export type Demand = Write | Listing | Commands | Capture | Picture;

export type Asked = ShowPass | Act | Demand;

export interface Welcome {
  say: "welcome";
  until: number;
  accounts: string[];
}

export interface Locked {
  say: "locked";
}

export interface All {
  say: "all";
  terminals: Shown[];
  sessions: SessionShown[];
  asked: boolean;
}

export interface Shown {
  id: number;
  name: string;
  account: string;
  since: number;
  session: string | null;
  inside: Inside;
}

export interface Inside {
  program: string;
  process: number;
  folder: string;
  free: boolean;
  typing: Typing;
}

export type Typing = "shown" | "hidden" | "read";

export interface SessionShown {
  id: string;
  name: string;
  account: string;
  since: number;
  windows: number;
  pages: number;
  inside: Inside;
  processes: number[];
}

export interface Change {
  say: "change";
  terminal: Shown;
}

export interface Begin {
  say: "begin";
  id: number;
  place: number;
  live: number;
  fresh: boolean;
  modes: string;
  columns: number;
  rows: number;
}

export interface Resized {
  say: "size";
  id: number;
  columns: number;
  rows: number;
}

export interface Ended {
  say: "ended";
  id: number;
}

export interface Done {
  say: "done";
  ask: number;
  id: number;
  lines: string[];
}

export interface Refusal {
  say: "refused";
  ask: number;
  why: string;
}

export type Said = Welcome | Locked | All | Change | Begin | Resized | Ended | Done | Refusal;
