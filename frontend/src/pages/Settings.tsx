/** What the user chooses, the same on every device. Nothing changes before a face or a finger. */

import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { refresh } from "../api/store";
import type { Access, Challenge, Key, Preferences, Saved } from "../api/types";
import { ask, faceId, reason, run } from "../api/control";
import { openWindow, redraw, say } from "../app/control";
import { glide } from "../app/glide";
import { lockTerminals } from "../app/orders";
import { isStill } from "../app/still";
import { holdsText } from "../app/unsent";
import { KeyFace, Sign } from "../terminal/icons";
import { PHONE_KEYS } from "../terminal/keys";
import { Fold, Group } from "../ui/blocks";
import { day, clock } from "../ui/format";
import { useAnswer } from "../windows/answer";
import { Field, Lines, Text } from "../windows/fields";
import { PasskeySetup } from "../windows/Window";

/** What is changed and not saved yet: it stays while other pages are open. */
let draft: Preferences | null = null;
/** What it changes. */
let before: Preferences | null = null;
/** Another device has changed one of the same settings meanwhile. */
let isShared = false;
/** What was sent last. */
let sent: Preferences | null = null;
holdsText(() => draft !== null);

const isSame = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);

/** What another device has saved comes under what is changed here. */
function follow(saved: Preferences) {
  if (!draft || !before || isSame(saved, before)) return;
  const [mine, was] = [draft, before];
  const changed = (Object.keys(mine) as (keyof Preferences)[]).filter(
    (key) => !isSame(mine[key], was[key]),
  );
  const isTwice = (key: keyof Preferences) =>
    !isSame(saved[key], was[key]) && !isSame(saved[key], mine[key]);
  isShared ||= !isSame(saved, sent) && changed.some(isTwice);
  draft = { ...saved, ...Object.fromEntries(changed.map((key) => [key, mine[key]])) };
  before = saved;
  if (isSame(draft, before)) forget();
}

const MOST_KEYS = 6;

export function SettingsPage({ d }: { d: Dashboard }) {
  follow(d.settings);
  const now = draft ?? d.settings;
  const change = (changes: Partial<Preferences>) => {
    before ??= d.settings;
    draft = { ...now, ...changes };
    if (isSame(draft, before)) forget();
    redraw();
  };
  return (
    <>
      <div class="pg settings">
        <Commands
          commands={now.commands}
          isSaved={!draft}
          onChange={(commands) => {
            change({ commands });
          }}
        />
        <Group name="Terminal">
          <Row name="Text on the iPhone">
            <Steps
              name="Text on the iPhone"
              value={now.phone_text}
              range={[9, 20]}
              unit="px"
              onChange={(phone_text) => {
                change({ phone_text });
              }}
            />
          </Row>
          <Row name="Text on the Mac">
            <Steps
              name="Text on the Mac"
              value={now.mac_text}
              range={[9, 24]}
              unit="px"
              onChange={(mac_text) => {
                change({ mac_text });
              }}
            />
          </Row>
          <Row name="A terminal starts in">
            <Text
              label="A terminal starts in"
              value={now.folder}
              placeholder="~"
              isCode
              onChange={(folder) => {
                change({ folder });
              }}
            />
          </Row>
          <Keys
            keys={now.keys}
            onChange={(keys) => {
              change({ keys });
            }}
          />
        </Group>
        <AccessGroup d={d} hours={now.hours}>
          <Row name={`${faceId()} opens the terminals for`}>
            <Steps
              name="Hours"
              value={now.hours}
              range={[1, 24]}
              unit={now.hours === 1 ? "hour" : "hours"}
              onChange={(hours) => {
                change({ hours });
              }}
            />
          </Row>
        </AccessGroup>
        <Group name="Alerts">
          <Limit name="Disk, when it is full at" id="storage" range={[50, 98]} now={now} onChange={change} />
          <Limit name="Memory, when it is used at" id="memory" range={[50, 99]} now={now} onChange={change} />
          <Limit name="Budget, when it is spent at" id="budget" range={[10, 100]} now={now} onChange={change} />
        </Group>
      </div>
      {draft && <Save draft={draft} />}
    </>
  );
}

function forget() {
  draft = before = sent = null;
  isShared = false;
}

function Save({ draft: written }: { draft: Preferences }) {
  const problem = problemOf(written);
  return (
    <div class="save" role="status">
      <span>
        {problem ?? (isShared ? "Also changed elsewhere" : "Not saved yet")}
      </span>
      <button
        class="soft"
        onClick={() => {
          forget();
          redraw();
        }}
      >
        Undo
      </button>
      <button
        class="main"
        disabled={!!problem}
        onClick={() => {
          openWindow({
            kind: "confirm",
            title: "Save the settings?",
            text: "They change on all your devices.",
            button: "Save",
            isSigned: true,
            send: async (challenge) => {
              const settings = (sent = draft); // not the one of the press: see `follow`
              try {
                if (settings && before) await run("settings.save", { settings, old: before }, challenge);
              } finally {
                // Or the old ones would be seen again until the next reading; and after a refusal,
                // what another device has saved is there for the next press.
                await refresh();
              }
              if (draft === settings) forget();
            },
            done: "Settings saved",
          });
        }}
      >
        Save
      </button>
    </div>
  );
}

function problemOf({ commands, folder }: Preferences): string | null {
  if (commands.some(({ name, text }) => !name.trim() || !text.trim())) {
    return "A name or a text is missing";
  }
  return folder && !/^~?\/|^~$/.test(folder) ? "A folder starts with / or ~/" : null;
}

const Row = ({ name, children }: { name: string; children: ComponentChildren }) => (
  <div class="it set">
    <span>{name}</span>
    {children}
  </div>
);

function Steps(props: {
  name: string;
  value: number;
  range: [number, number];
  unit: string;
  by?: number;
  onChange: (value: number) => void;
}) {
  const { name, value, unit, by = 1 } = props;
  const [low, high] = props.range;
  const to = (next: number) => () => {
    props.onChange(Math.max(low, Math.min(high, next)));
  };
  return (
    <span class="steps">
      <button aria-label={`${name}: less`} disabled={value <= low} onClick={to(value - by)}>
        −
      </button>
      <output>
        {value} {unit}
      </output>
      <button aria-label={`${name}: more`} disabled={value >= high} onClick={to(value + by)}>
        +
      </button>
    </span>
  );
}

const Limit = (props: {
  name: string;
  id: "storage" | "memory" | "budget";
  range: [number, number];
  now: Preferences;
  onChange: (changes: Partial<Preferences>) => void;
}) => (
  <Row name={props.name}>
    <Steps
      name={props.name}
      value={props.now[props.id]}
      range={props.range}
      unit="%"
      by={5}
      onChange={(value) => {
        props.onChange({ [props.id]: value });
      }}
    />
  </Row>
);

function Commands(props: {
  commands: Saved[];
  isSaved: boolean;
  onChange: (commands: Saved[]) => void;
}) {
  const { commands, onChange } = props;
  /** They have no name of their own: each one keeps its row, open or not, when it moves. */
  const rows = useRef<number[]>([]);
  /** Before the changes: "Undo" gives each one its row back. */
  const before = useRef({ commands: "", rows: rows.current });
  const all = JSON.stringify(commands);
  if (before.current.commands === all) rows.current = before.current.rows;
  if (rows.current.length !== commands.length) rows.current = commands.map((_, i) => i);
  if (props.isSaved) before.current = { commands: all, rows: rows.current };
  const put = (at: number, changes: Partial<Saved>) => {
    onChange(commands.map((saved, i) => (i === at ? { ...saved, ...changes } : saved)));
  };
  /** What changes the list: the same with its rows. */
  const arrange = (change: <Item>(all: Item[], fresh: Item) => Item[]) => {
    rows.current = change(rows.current, Math.max(-1, ...rows.current) + 1);
    glide(() => {
      onChange(change(commands, { name: "", text: "", runs: true }));
    });
  };
  const add = (
    <button
      class="plus"
      aria-label="New command"
      title="New command"
      onClick={() => {
        const last = commands.at(-1);
        // One that is still empty is enough.
        if (!last || last.name || last.text) arrange((all, fresh) => [...all, fresh]);
        const row = document.querySelector("#app details.cmdrow:last-of-type");
        if (!row?.matches(".on")) row?.querySelector("summary")?.click();
        // During the press: a phone only opens its keyboard then.
        row?.querySelector("input")?.focus({ preventScroll: true });
        // The bar that saves is over the end of the page.
        row?.scrollIntoView({ block: "center", behavior: isStill() ? "auto" : "smooth" });
      }}
    />
  );
  return (
    <Group name="Saved commands" count={commands.length || undefined} side={add}>
      {!commands.length && <p class="none">None yet.</p>}
      {commands.map((saved, i) => (
        <Fold
          key={rows.current[i]}
          id={`command ${rows.current[i] ?? i}`}
          kind="cmdrow"
          open={!saved.name && !saved.text}
          summary={
            <>
              <span class="n">
                <b>{saved.name || "New command"}</b>
                {saved.text && <small class="sub">{saved.text.split("\n")[0]}</small>}
              </span>
              <span class="w">{saved.runs ? "Runs at once" : "Only written"}</span>
            </>
          }
        >
          {() => (
            <div class="fields">
              <Field name="Name" wide>
                <Text
                  value={saved.name}
                  onChange={(name) => {
                    put(i, { name });
                  }}
                />
              </Field>
              <Field name="Command" wide>
                <Lines
                  value={saved.text}
                  rows={Math.min(8, saved.text.split("\n").length + 1)}
                  isCode
                  onChange={(text) => {
                    put(i, { text });
                  }}
                />
              </Field>
              <div class="orders">
                <label class="tick">
                  <input
                    type="checkbox"
                    checked={saved.runs}
                    onChange={({ currentTarget }) => {
                      put(i, { runs: currentTarget.checked });
                    }}
                  />
                  <span>Run it at once</span>
                </label>
                <button
                  class="act"
                  disabled={i === 0}
                  onClick={() => {
                    arrange((all) => all.toSpliced(i - 1, 2, ...all.slice(i - 1, i + 1).reverse()));
                  }}
                >
                  Move up
                </button>
                <button
                  class="act tb"
                  onClick={() => {
                    arrange((all) => all.toSpliced(i, 1));
                  }}
                >
                  Remove
                </button>
              </div>
            </div>
          )}
        </Fold>
      ))}
    </Group>
  );
}

/** The row of the phone: a press puts a key in it, or takes it out. */
function Keys({ keys, onChange }: { keys: Key[]; onChange: (keys: Key[]) => void }) {
  const names = Object.keys(PHONE_KEYS) as Key[];
  const isFull = keys.length >= MOST_KEYS;
  return (
    <div class="it keyset">
      <span>
        Keys on the iPhone <small>up to {MOST_KEYS}</small>
      </span>
      <div class="phone" aria-hidden="true">
        {keys.map((key) => (
          <i key={key}>
            <KeyFace name={key} />
          </i>
        ))}
        <i class="kon">
          <Sign name="board" />
        </i>
      </div>
      <ul>
        {names.map((key) => {
          const isIn = keys.includes(key);
          return (
            <li key={key}>
              <button
                aria-pressed={isIn}
                aria-label={PHONE_KEYS[key].words}
                title={PHONE_KEYS[key].words}
                disabled={!isIn && isFull}
                onClick={() => {
                  onChange(isIn ? keys.filter((known) => known !== key) : [...keys, key]);
                }}
              >
                <KeyFace name={key} />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function AccessGroup(props: { d: Dashboard; hours: number; children: ComponentChildren }) {
  const { d } = props;
  const [turn, setTurn] = useState(0);
  const again = () => {
    setTurn((times) => times + 1);
  };
  const { answer: access, problem } = useAnswer<Access>(() => ask("access", {}), turn);

  const addPasskey = async () => {
    try {
      const challenge: Challenge = await ask("challenge", {});
      const ready = () => {
        openWindow(null);
        again();
      };
      openWindow({
        kind: "form",
        form: () => <PasskeySetup challenge={challenge} onReady={ready} />,
      });
    } catch (problem) {
      say(reason(problem));
    }
  };
  const lock = () => {
    lockTerminals(faceId(), again);
  };
  const { passes = [], passkeys = [] } = access ?? {};
  const when = (at: number) => `${day(at, d.now)}, ${clock(at)}`;
  return (
    <Group
      name="Access"
      side={
        passes.length > 0 && (
          <button class="act" onClick={lock}>
            Lock everything
          </button>
        )
      }
    >
      {props.children}
      {problem && <p class="none">{problem}</p>}
      {passes.map(({ device, since, until }) => (
        <div class="it set" key={`${device} ${since}`}>
          <span>
            {device} <small>opened {when(since)}</small>
          </span>
          <span>until {when(until)}</span>
        </div>
      ))}
      {access && !passes.length && (
        <div class="it set">
          <span>The terminals are locked on every device</span>
        </div>
      )}
      {passkeys.map(({ id, added }, i) => (
        <div class="it set" key={id}>
          <span>
            Passkey {passkeys.length > 1 ? i + 1 : ""} <small>added {when(added)}</small>
          </span>
          {passkeys.length > 1 && (
            <button
              class="act tb"
              onClick={() => {
                openWindow({
                  kind: "confirm",
                  title: "Remove this passkey?",
                  text: "The devices that use it cannot confirm anything any more.",
                  button: "Remove",
                  isGrave: true,
                  isSigned: true,
                  send: (challenge) => run("passkey.remove", { id }, challenge).then(again),
                  done: "Passkey removed",
                });
              }}
            >
              Remove
            </button>
          )}
        </div>
      ))}
      <div class="it set">
        <span>
          A device of another Apple account
        </span>
        <button class="act" onClick={() => void addPasskey()}>
          Add a passkey
        </button>
      </div>
    </Group>
  );
}
