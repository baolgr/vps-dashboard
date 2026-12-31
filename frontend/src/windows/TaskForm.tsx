/** Gives a task to a model. It only proposes changes: nothing is applied. */

import { useState } from "preact/hooks";
import { ask, run } from "../api/control";
import type { Offer } from "../api/types";
import { recall, remember } from "../app/device";
import { NO_PROJECT, partsOf, projectName } from "../model/mistral";
import { Choice } from "../ui/blocks";
import { usd } from "../ui/format";
import { useAnswer } from "./answer";
import { Field, Lines, Pick, Text } from "./fields";
import { Sender, Title } from "./Window";

const NONE: Offer = { projects: [], roles: [], max_cents: 0, max_minutes: 0 };

const written = (cents: number) => (cents / 100).toFixed(2);

/** The highest allowed, and two smaller ones. */
const steps = (most: number, shares: number[]) =>
  [...new Set(shares.map((share) => Math.round(most * share)))].filter((value) => value > 0);

/** A value to type, and the usual ones below it. */
function Limit(props: {
  name: string;
  unit: string;
  keys: "decimal" | "numeric";
  /** As it is written in the box. */
  value: string;
  options: { id: string; name: string }[];
  /** The option that says the same as what is typed. */
  same: string;
  error: string;
  onChange: (value: string) => void;
}) {
  const [wasLeft, setWasLeft] = useState(false);
  return (
    <div class="limit">
      <Field
        name={props.name}
        error={wasLeft && props.error ? props.error : undefined}
        onLeave={() => {
          setWasLeft(true);
        }}
      >
        <Text value={props.value} onChange={props.onChange} keys={props.keys} unit={props.unit} />
      </Field>
      <Choice
        name={`${props.name}, usual values`}
        options={props.options}
        value={props.same}
        onChange={props.onChange}
      />
    </div>
  );
}

interface Draft {
  task: string;
  picked: { project?: string; role?: string; dollars?: string; minutes?: string };
}
const EMPTY: Draft = { task: "", picked: {} };
/** What is written and not sent yet: it stays when the window closes, and when Safari loads the page
 * again because it needed its memory. */
const PLACE = "task";
let draft = { ...EMPTY, ...(recall(PLACE) as Partial<Draft> | null) };
const setKept = (next: Draft) => {
  draft = next;
  remember(PLACE, next.task.trim() ? next : null);
};

export function TaskForm() {
  const { answer: offer, problem } = useAnswer(() => ask("mistral.offer", {}));
  const [{ task, picked }, setDraft] = useState(draft);
  const change = (changes: Partial<Draft>) => {
    setKept({ ...draft, ...changes });
    setDraft(draft);
  };
  const pick = (choice: Draft["picked"]) => {
    change({ picked: { ...picked, ...choice } });
  };
  const { projects, roles, max_cents, max_minutes } = offer ?? NONE;
  // What was picked before may not be offered any more.
  const project = projects.find((id) => id === picked.project) ?? projects[0] ?? "";
  const role = (roles.find(({ id }) => id === picked.role) ?? roles[0])?.id ?? "";
  const dollars = picked.dollars ?? written(max_cents);
  const typed = picked.minutes ?? String(max_minutes);
  const cents = partsOf(dollars, max_cents, 100);
  const minutes = partsOf(typed, max_minutes);
  const isFree = project === NO_PROJECT;
  return (
    <Sender
      button="Give the task"
      isBlocked={!offer || !task.trim() || !cents || !minutes}
      send={async () => {
        const sent = draft;
        await run("mistral.start", { project, role, task: task.trim(), cents, minutes });
        if (draft === sent) setKept(EMPTY); // or the next one is being written
      }}
      done="Task sent to Mistral"
    >
      <Title>New task</Title>
      <p>
        {isFree
          ? "The model works from what it knows, without your files or the Web."
          : "The model works on a copy of the project and proposes changes. Nothing is applied."}
      </p>
      {problem && <p class="tb">{problem}</p>}
      <div class="fields">
        <Field name="What it must do" wide>
          <Lines
            value={task}
            onChange={(text) => {
              change({ task: text });
            }}
            rows={6}
            placeholder={
              isFree
                ? "Ask a question, or say what to write."
                : "Say what must change, where, and how to know that it works."
            }
          />
        </Field>
        <Field name="Project">
          <Pick
            value={project}
            options={projects.map((id) => ({ id, name: projectName(id) }))}
            onChange={(id) => {
              pick({ project: id });
            }}
          />
        </Field>
        <Field name="Model">
          <Pick
            value={role}
            options={roles.map(({ id, model }) => ({ id, name: model }))}
            onChange={(id) => {
              pick({ role: id });
            }}
          />
        </Field>
        <Limit
          name="Spend at most"
          unit="dollars"
          keys="decimal"
          value={dollars}
          options={steps(max_cents, [1 / 3, 2 / 3, 1]).map((value) => ({
            id: written(value),
            name: usd(value / 100),
          }))}
          same={written(cents)}
          error={cents ? "" : `From $0.01 to ${usd(max_cents / 100)}, in whole cents.`}
          onChange={(value) => {
            pick({ dollars: value });
          }}
        />
        <Limit
          name="Stop after"
          unit="minutes"
          keys="numeric"
          value={typed}
          options={steps(max_minutes, [1 / 3, 2 / 3, 1]).map((value) => ({
            id: String(value),
            name: String(value),
          }))}
          same={String(minutes)}
          error={minutes ? "" : `From 1 to ${max_minutes} minutes, a whole number.`}
          onChange={(value) => {
            pick({ minutes: value });
          }}
        />
      </div>
    </Sender>
  );
}
