import { useEffect, useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { load, useText } from "../api/documents";
import { readTasks, store } from "../api/store";
import type { Task } from "../api/types";
import { openWindow, reveal } from "../app/control";
import { glide } from "../app/glide";
import { arrive } from "../app/touch";
import {
  mistralTitle,
  projectName,
  spentThisMonth,
  tasksIn,
  tasksOf,
  taskViews,
  type TaskView,
} from "../model/mistral";
import { darkTitle, isDark, knownAt } from "../model/status";
import { Changes, linesOf, parsePatch, PatchStart } from "../text/patch";
import { parseProse, SectionView } from "../text/prose";
import { TextBlock } from "../text/TextBlock";
import {
  Attention,
  Bars,
  Facts,
  Fold,
  Group,
  Hero,
  List,
  Order,
  SeenButton,
} from "../ui/blocks";
import { pauseMistral, resumeMistral, stopTask } from "../windows/asks";
import { Pick } from "../windows/fields";
import { ago, exactly, monthName, num, some, usd } from "../ui/format";
import { Breakable, Swatch } from "../ui/marks";

/** A longer result shows its beginning and opens in the sheet. `drawn`: with the lines around. */
const LONG = { lines: 14, drawn: 30, words: 120 };
const ALL = "All types";
/** The address of the button that lets Mistral start again. */
const PAUSE = "pause";

export function Mistral({ d, item }: { d: Dashboard; item: string | null }) {
  const [kind, setKind] = useState(ALL);
  const [asked, setAsked] = useState(false);
  const { data } = d.mistral;
  const all = tasksOf(d, store.tasks);
  const total = data ? data.running + data.waiting + data.finished : 0;
  const unread = Math.max(0, total - all.length);
  const isUnknown = !!item && item !== PAUSE && !all.some(({ id }) => id === item);
  const needsAll = unread > 0 && (asked || kind !== ALL || isUnknown);
  useEffect(() => {
    if (!needsAll) return;
    void readTasks();
  }, [needsAll, d.mistral.at]); // again with each reading, as long as it fails
  /** An older task is only drawn once the movement of the page has ended. */
  const wasUnknown = useRef(false);
  useEffect(() => {
    if (wasUnknown.current && !isUnknown) reveal(null);
    wasUnknown.current = isUnknown;
  }, [isUnknown]);

  const dark = isDark(d, "mistral");
  const old = darkTitle(d, "mistral");
  if (!data) {
    return (
      <Hero d={d} focus="mistral" title={old.long}>
        <p class="lead">{old.lead}</p>
      </Hero>
    );
  }
  const tasks = taskViews(all, d.alerts);
  const kinds = [...new Set(tasks.map((task) => task.kind))].sort();
  const ofKind = tasks.filter((task) => kind === ALL || task.kind === kind);
  const shown = tasksIn(ofKind, "idle");
  const missing = kind === ALL ? unread : 0;
  const month = data.months[0] ? monthName(data.months[0].month, d.now) : "this month";
  const row = (task: TaskView) => (
    <TaskRow key={task.id} d={d} task={task} target={task.id === item} />
  );
  const isTarget = (task: TaskView) => task.id === item;
  const group = (name: string, list: TaskView[]) =>
    list.length > 0 && (
      <Group name={name} count={list.length}>
        <List id={name} items={list} first={8} has={isTarget}>
          {row}
        </List>
      </Group>
    );
  return (
    <>
      <Hero d={d} focus="mistral" title={dark ? old.long : mistralTitle(data, tasks).long}>
        <p class="lead">
          {dark ? old.lead : `${usd(spentThisMonth(data))} spent in ${month}`}
        </p>
      </Hero>
      <div class="pg two">
        <div>
          {isUnknown && !unread && <p class="none">Task {item} is not listed any more.</p>}
          <div class="sift">
            {kinds.length > 1 && (
              <Pick
                label="Type"
                value={kind}
                options={[ALL, ...kinds].map((name) => ({ id: name, name }))}
                onChange={(id) => {
                  glide(() => {
                    setKind(id);
                  });
                }}
              />
            )}
            {!data.frozen && (
              <button
                class="new"
                onClick={() => {
                  openWindow({ kind: "task" });
                }}
              >
                New task
              </button>
            )}
          </div>
          <Attention d={d} page="mistral" />
          {group("To review", tasksIn(ofKind, "you"))}
          {group("Running", tasksIn(ofKind, "work"))}
          {group("Waiting", tasksIn(ofKind, "wait"))}
          <Group
            name="Finished"
            count={shown.length + missing}
          >
            {shown.length > 0 ? (
              <List
                key={kind}
                id={`tasks ${kind}`}
                items={shown}
                first={8}
                has={isTarget}
                missing={missing}
                onMore={() => {
                  setAsked(true);
                }}
              >
                {row}
              </List>
            ) : (
              !unread && <p class="none">Nothing yet.</p>
            )}
            {needsAll && store.lost.tasks && (
              <p class="none">The older tasks cannot be read for now.</p>
            )}
          </Group>
        </div>
        <div>
          <Bars
            name="Spending"
            rows={data.months.map((spending) => ({
              name: monthName(spending.month, d.now),
              value: spending.spent,
            }))}
            text={usd}
          />
          <aside class="side gate" data-id={PAUSE}>
            <h2>New tasks</h2>
            <p>
              {data.frozen
                ? "Paused. Nothing starts and nothing is spent."
                : data.service_running
                  ? "They start as they come."
                  : "The service is not running: nothing starts before it does."}
            </p>
            <Order
              id="mistral"
              window={() => (data.frozen ? resumeMistral() : pauseMistral(data.running))}
            >
              {data.frozen ? "Let it start again" : "Pause Mistral"}
            </Order>
          </aside>
        </div>
      </div>
    </>
  );
}

function TaskRow({ d, task, target }: { d: Dashboard; task: TaskView; target: boolean }) {
  const { result } = task;
  const path = `mistral/${task.id}`;
  const tone = task.bad ? "tb" : "no";
  const isDone = task.step === "idle";
  const when = task.at ? ago(task.at, d.now) : "";
  const summary = (
    <>
      <span class="n">
        <Swatch kind={task.step} />
        <b>{task.title}</b>
        <small class="sub">{task.kind}</small>
      </span>
      <span class={`st ${tone}`}>{isDone && task.word}</span>
      <span class="c">{task.cost !== null && usd(task.cost)}</span>
      <span class="w">
        <span class="k">{task.kind}, </span>
        {when}
        {isDone && (
          <span class="k">
            {", "}
            <span class={task.bad ? "tb" : ""}>{task.word.toLowerCase()}</span>
          </span>
        )}
      </span>
    </>
  );
  const files = result?.kind === "patch" && (
    <>
      {num(result.files)}{" "}
      <small>
        <Changes added={result.added} removed={result.removed} />
      </small>
    </>
  );
  return (
    <Fold
      id={task.id}
      kind="four"
      target={target}
      prepare={result ? () => void load(path) : undefined}
      summary={summary}
    >
      {() => (
        <>
          <p class="why">
            {task.state === "running" &&
              (knownAt(d, d.mistral) < d.now
                ? "It was running."
                : "Still running. The result comes at the end.")}
            {task.state === "waiting" && "It has not started yet."}
            {task.note}
          </p>
          <Facts
            blocks={[
              [
                ["Time", task.seconds !== null && exactly(task.seconds)],
                ["Requests", task.requests !== null && num(task.requests)],
                ["Files", files || null],
                ["Words", result?.kind === "text" ? num(result.words) : null],
              ],
              [
                ["Model", task.model && <Breakable text={task.model} />, "wide"],
                ["Task", task.id],
                ["Project", task.project && <Breakable text={projectName(task.project)} />, "wide"],
              ],
            ]}
          />
          {result && <ResultBlock path={path} result={result} />}
          <SeenButton d={d} link={path}>
            Mark as reviewed
          </SeenButton>
          {task.state !== "finished" && (
            <Order id={task.id} window={() => stopTask(task)} isGrave>
              Stop this task
            </Order>
          )}
        </>
      )}
    </Fold>
  );
}

function ResultBlock({ path, result }: { path: string; result: NonNullable<Task["result"]> }) {
  const text = useText(path, "", arrive);
  const href = `#${path}/read`;
  if (result.kind === "patch") {
    const files = text ? parsePatch(text) : [];
    const changes = result.added + result.removed;
    const isLong = changes > LONG.lines || linesOf(files).length > LONG.drawn;
    const words = result.files > 1 ? `Read all ${num(result.files)} files` : "Read all the changes";
    return (
      <TextBlock name="Proposed changes" text={text} long={isLong ? { href, words } : null}>
        {() => (
          <pre tabIndex={0} class={isLong ? "cut" : ""}>
            <PatchStart files={files} count={isLong ? 11 : LONG.drawn} />
          </pre>
        )}
      </TextBlock>
    );
  }
  const isLong = result.words > LONG.words;
  const words = `Read all ${some(result.words, "word")}`;
  return (
    <TextBlock name="Result" text={text} long={isLong ? { href, words } : null}>
      {(prose) => (
        <div class={`prose ${isLong ? "cut" : ""}`}>
          {parseProse(isLong ? prose.slice(0, 4000) : prose)
            .slice(0, isLong ? 2 : undefined)
            .map((section, i) => (
              <SectionView key={i} section={section} blocks={isLong ? 6 : Infinity} />
            ))}
        </div>
      )}
    </TextBlock>
  );
}
