/** Creates a budget, or changes one. Four fields matter; the others are copied from another budget. */

import { useEffect, useRef, useState } from "preact/hooks";
import { ask, run } from "../api/control";
import type { Dashboard } from "../api/dashboard";
import type { Budgets, Check, Settings } from "../api/types";
import { openWindow } from "../app/control";
import { isStill } from "../app/still";
import { holdsText } from "../app/unsent";
import {
  BLANK,
  draftOf,
  givesMore,
  longestJob,
  number,
  problems,
  settingsOf,
  toCheck,
  type Draft,
} from "../model/budgets";
import { percent } from "../model/cluster";
import { Bar } from "../ui/blocks";
import { amount, date, isoDay, num } from "../ui/format";
import { useAnswer } from "./answer";
import { cancelAll, deleteBudget } from "./asks";
import { Field, Lines, Pick, Text } from "./fields";
import { Ends, Sender, Title, type Status } from "./Window";

/** What is written and not saved yet, by the name of the budget: a swipe from the edge of the screen
 * closes the window with its page. */
const unsaved = new Map<string, Unsaved>();
interface Unsaved {
  /** The settings that it changes. `null`: those that have just been saved, whatever they are. */
  was: string | null;
  base: Settings;
  draft: Draft;
}
holdsText(() => unsaved.size > 0);

export function BudgetForm({ d, name }: { d: Dashboard; name: string | null }) {
  const { answer: budgets, problem } = useAnswer(() => ask("budgets", {}));
  const old = budgets?.settings.find((settings) => settings.name === name) ?? null;
  const isLost = budgets && name && !old;
  if (budgets && !isLost) return <Form d={d} budgets={budgets} old={old} />;
  return (
    <div class="wb">
      <Title>{name ? `Budget ${name}` : "New budget"}</Title>
      <p class={problem ? "oops" : "wait-for"} role="status">
        {problem || (isLost ? "Its settings cannot be read." : "Reading the settings")}
      </p>
      <Ends>
        <button
          class="soft"
          onClick={() => {
            openWindow(null);
          }}
        >
          Close
        </button>
      </Ends>
    </div>
  );
}

/** Asks the server to check the settings, once they are right by themselves and left alone. */
function useCheck(next: Settings, asked: { what: string; isTried: boolean } | null) {
  const [answer, setAnswer] = useState<{ what: string; check: Check | null } | null>(null);
  const { what = null, isTried = false } = asked ?? {};
  const latest = useRef(next);
  /** One at a time: a slow compute server must not be asked again and again. */
  const last = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    latest.current = next;
  });
  useEffect(() => {
    if (what === null) return;
    let isOld = false;
    const say = (check: Check | null) => {
      if (!isOld) setAnswer({ what, check });
    };
    const timer = setTimeout(() => {
      last.current = last.current.then(async () => {
        if (isOld) return;
        await ask("budget.check", { settings: latest.current, isTried }).then(say, () => {
          say(null);
        });
      });
    }, 600);
    return () => {
      isOld = true;
      clearTimeout(timer);
    };
  }, [what, isTried]);
  if (!asked) return null;
  return answer?.what === what ? answer : ("busy" as const);
}

const inDays = (now: number, days: number) => isoDay(now + days * 24 * 3600);

function Form({ d, budgets, old }: { d: Dashboard; budgets: Budgets; old: Settings | null }) {
  const hostName = (id: string) => budgets.hosts.find((host) => host.id === id)?.name ?? id;
  /** Those that can be copied, the deleted ones last. */
  const others = [...budgets.settings, ...budgets.deleted];
  const first = old ?? others[0] ?? { ...BLANK, host: budgets.hosts[0]?.id ?? "" };
  const place = old?.name ?? "";
  const [was] = useState(() => JSON.stringify(old));
  const [kept] = useState(() => {
    const found = unsaved.get(place);
    return found?.was === was || found?.was === null ? found : undefined; // or it was changed from elsewhere
  });
  const [start] = useState<Draft>(() =>
    old
      ? draftOf(old)
      : { ...draftOf(first), name: "", description: "", gpu_hours: "", expires: inDays(d.now, 30) },
  );
  const [base, setBase] = useState(kept?.base ?? first);
  const [draft, setDraft] = useState(kept?.draft ?? start);
  const forget = () => unsaved.delete(place);
  useEffect(() => {
    if (draft !== start) unsaved.set(place, { was, base, draft });
  }, [place, was, base, draft, start]);
  const [presses, setPresses] = useState(0);
  const wasPressed = presses > 0;
  const [isOpen, setOpen] = useState(false);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const set = (key: keyof Settings) => (value: string) => {
    setDraft({ ...draft, [key]: value });
  };
  /** Copies all but what is written in the first fields. */
  const copy = (from: Settings, host = draft.host) => {
    const { name, expires, gpu_hours, description } = draft;
    setBase(from);
    setDraft({ ...draftOf(from), name, expires, gpu_hours, description, host });
  };

  const next = settingsOf(draft);
  const taken = others.map(({ name }) => name).filter((name) => name !== old?.name);
  const ours = problems(next, { taken, today: isoDay(d.now), was: old?.expires });
  const asked = Object.keys(ours).length ? null : toCheck(old, next);
  const checked = useCheck(next, asked);
  const check = checked && checked !== "busy" ? checked.check : null;
  const wrong: Partial<Record<string, string>> = { ...check?.wrong, ...ours };
  const where = hostName(draft.host);
  const toFix = Object.keys(wrong);
  const status: Status | null = asked
    ? statusOf(checked, asked.isTried, where)
    : wasPressed && toFix.length
      ? { kind: "bad", words: `To fix: ${toFix.map(nameOf).join(", ")}` }
      : null;
  /** Not while it is written: once the field is left, or the button pressed. */
  const about = (key: keyof Settings) => ({
    error: wasPressed || left.has(key) || check?.wrong[key] ? wrong[key] : undefined,
    onLeave: () => {
      if (draft[key] !== start[key]) setLeft(new Set([...left, key]));
    },
  });
  const isStranger = !old && (!others.length || base.host !== draft.host);
  const isWrongInside = (wasPressed || !!check) && toFix.some((key) => !MAIN.has(key));
  const fields = useRef<HTMLDivElement>(null);
  // To the first thing to fix, at each press and not while it is being fixed.
  useEffect(() => {
    if (!presses) return;
    // The advanced ones are beside them.
    const first = fields.current?.closest("form")?.querySelector("small.tb");
    first?.scrollIntoView({ block: "center", behavior: isStill() ? "auto" : "smooth" });
  }, [presses]);

  const now = d.cluster.data?.campaigns.find(({ name }) => name === old?.name);
  const active = d.cluster.data?.jobs.filter(
    ({ campaign, state }) => campaign === old?.name && state !== "failed",
  );
  const isSame = old !== null && JSON.stringify(next) === JSON.stringify(old);
  const hours = number(draft.gpu_hours);
  const until = draft.expires ? date(Date.parse(`${draft.expires}T17:00Z`) / 1000) : "";
  const isSigned = givesMore(old, next);
  return (
    <Sender
      button={old ? "Save" : "Create"}
      isSigned={isSigned}
      isBlocked={isSame || status?.kind === "doing" || status?.kind === "bad"}
      status={status}
      isReady={() => {
        setPresses(presses + 1);
        return !toFix.length;
      }}
      send={async (challenge) => {
        const said = await run("budget.save", { settings: next, old }, isSigned ? challenge : null);
        const written = unsaved.get(place);
        if (written?.draft === draft) forget();
        else if (written) written.was = null; // more was written since
        return said;
      }}
      onCancel={forget}
      done={old ? `Budget ${next.name} saved` : `Budget ${next.name} created`}
      aside={
        old && (
          <button
            type="button"
            class="soft tb"
            onClick={() => {
              const end = deleteBudget(old.name);
              const send = () => end.send(null).then(forget);
              openWindow(active?.length ? cancelAll(old.name, active) : { ...end, send });
            }}
          >
            Delete
          </button>
        )
      }
    >
      <Title>{old ? `Budget ${old.name}` : "New budget"}</Title>
      {kept && <p>What you had written is still there, not saved.</p>}
      <div class="fields" ref={fields}>
        {!old && (
          <>
            <Field name="Name" {...about("name")}>
              <Text value={draft.name} onChange={set("name")} />
            </Field>
            <Field name="Compute server">
              <Pick
                value={draft.host}
                options={budgets.hosts}
                onChange={(host) => {
                  copy(others.find((settings) => settings.host === host) ?? base, host);
                }}
              />
            </Field>
          </>
        )}
        <Field name="Limit" {...about("gpu_hours")}>
          <Text value={draft.gpu_hours} onChange={set("gpu_hours")} keys="decimal" unit="GPU-h" />
        </Field>
        <Field name="Last day" {...about("expires")}>
          <Text value={draft.expires} onChange={set("expires")} type="date" />
        </Field>
      </div>
      <Meaning
        used={now?.used ?? 0}
        reserved={now?.reserved ?? 0}
        hours={hours}
        longest={longestJob(next)}
        where={where}
        until={until}
        isNew={!old}
      />
      {!old && !others.length && (
        <p class="tw">There is no budget to copy: fill in the settings below.</p>
      )}
      {!old && others.length > 0 && (
        <div class="fields">
          <Field
            name="Same settings as"
            wide
            hint={
              isStranger && (
                <b class="tw">
                  No budget on {hostName(draft.host)} yet: check the settings below, they come from{" "}
                  {hostName(base.host)}.
                </b>
              )
            }
          >
            <Pick
              value={base.name}
              options={others.map((settings) => ({
                id: settings.name,
                name: `${settings.name}, ${hostName(settings.host)}${budgets.deleted.includes(settings) ? ", deleted" : ""}`,
              }))}
              onChange={(name) => {
                const from = others.find((settings) => settings.name === name);
                if (from) copy(from);
              }}
            />
          </Field>
        </div>
      )}
      <details
        class="adv"
        open={isOpen || isStranger || isWrongInside}
        onToggle={(event) => {
          setOpen(event.currentTarget.open);
        }}
      >
        <summary>Advanced</summary>
        <div class="fields">
          <Field name="What it is for" wide>
            <Text value={draft.description} onChange={set("description")} />
          </Field>
        </div>
        {GROUPS.map(({ title, fields }) => (
          <div class="fields" key={title}>
            <h3>{title}</h3>
            {fields.map(({ key, name, rows, unit, isCode, wide }) => (
              <Field key={key} name={name} {...about(key)} wide={wide ?? !!rows}>
                {rows ? (
                  <Lines value={draft[key]} onChange={set(key)} rows={rows} isCode />
                ) : (
                  <Text
                    value={draft[key]}
                    onChange={set(key)}
                    isCode={isCode ?? false}
                    {...(unit !== undefined && { unit, keys: "numeric" as const })}
                  />
                )}
              </Field>
            ))}
          </div>
        ))}
      </details>
    </Sender>
  );
}

function statusOf(checked: ReturnType<typeof useCheck>, isTried: boolean, where: string): Status {
  if (!checked || checked === "busy") {
    return { kind: "doing", words: isTried ? `Trying these settings on ${where}` : "Checking" };
  }
  const { check } = checked;
  if (!check) return { kind: "warn", words: "The settings could not be checked." };
  if (check.refusal) return { kind: "bad", words: `${where} refuses these settings: ${check.refusal}` };
  const refused = Object.entries(check.wrong);
  const [first] = refused;
  if (first) {
    const [key, why] = first;
    const words = refused.length > 1 ? `Refused: ${refused.map(([key]) => nameOf(key)).join(", ")}` : `${nameOf(key)}: ${why}`;
    return { kind: "bad", words };
  }
  if (isTried && !check.was_tried) {
    return { kind: "warn", words: `${where} is not connected: it has not tried these settings.` };
  }
  return { kind: "good", words: isTried ? `${where} accepts these settings.` : "These settings are right." };
}

const MAIN = new Set<string>(["name", "host", "gpu_hours", "expires"]);

interface FieldView {
  key: keyof Settings;
  name: string;
  /** Several lines, one value on each. */
  rows?: number;
  /** A number. */
  unit?: string;
  isCode?: boolean;
  wide?: boolean;
}

const GROUPS: { title: string; fields: FieldView[] }[] = [
  {
    title: "Limits",
    fields: [
      { key: "max_time", name: "Longest job" },
      { key: "max_active_jobs", name: "Jobs at the same time", unit: "" },
      { key: "max_attempts_per_task", name: "Attempts for a task", unit: "" },
      { key: "max_submits_per_hour", name: "Jobs sent in an hour", unit: "" },
    ],
  },
  {
    title: "Jobs",
    fields: [
      { key: "scripts", name: "Scripts, one on each line", rows: 4 },
      { key: "env_allowed", name: "Environment variables", isCode: true, wide: true },
      { key: "gpus_allowed", name: "GPUs of a job" },
      { key: "gpu_option", name: "Option for the GPUs", isCode: true },
      { key: "account", name: "Account", isCode: true },
      { key: "partition", name: "Partition", isCode: true },
      { key: "extra_args", name: "Other options, one on each line", rows: 2 },
    ],
  },
  {
    title: "Files on the server",
    fields: [
      { key: "root", name: "Folder", isCode: true, wide: true },
      { key: "snapshots", name: "Code, inside the folder", isCode: true },
      { key: "logs", name: "Logs, inside the folder", isCode: true },
      { key: "pull_roots", name: "Folders that can be copied back", rows: 2 },
      { key: "pull_suffixes", name: "Types of files that can be copied back", rows: 3 },
      { key: "max_pull_mb", name: "Copied back at most", unit: "MB" },
      { key: "max_push_mb", name: "Code sent at most", unit: "MB" },
    ],
  },
];

const nameOf = (key: string) =>
  ({ name: "Name", gpu_hours: "Limit", expires: "Last day" })[key] ??
  GROUPS.flatMap(({ fields }) => fields).find((field) => field.key === key)?.name ??
  key;

/** What the limit means, drawn while it is written. */
function Meaning(props: {
  used: number;
  reserved: number;
  hours: number;
  where: string;
  until: string;
  isNew: boolean;
  longest: ReturnType<typeof longestJob>;
}) {
  const { used, reserved, hours, where, until, longest } = props;
  const taken = used + reserved;
  const isShort = hours < taken;
  return (
    <div class="mean">
      <Bar value={percent(used, hours)} more={percent(reserved, hours)} />
      <p class={hours > 0 && (isShort || longest) ? "tw" : ""}>
        {!(hours > 0)
          ? "The agents cannot go over this limit."
          : isShort
            ? `${amount(taken)} GPU-h are already used or reserved: no new job can start.`
            : longest
              ? `The longest job allowed takes ${short(longest.hours)} GPU-h: more than this limit.`
              : `The agents can ${props.isNew ? "" : "still "}use ${short(hours - taken)} GPU-h on ${where}${until && ` until ${until}`}.`}
      </p>
    </div>
  );
}

const short = (hours: number) => (hours < 100 ? amount(hours) : num(Math.round(hours)));
