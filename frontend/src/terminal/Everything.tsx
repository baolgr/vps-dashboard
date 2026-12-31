/** Everything that is open on the server: the terminals of this page, and all the sessions of tmux,
 * also those opened over SSH. A row opens in place, as the one of a job. */

import { useEffect, useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import type { SessionShown, Shown } from "../api/types";
import { reason } from "../api/control";
import { openWindow, say } from "../app/control";
import { sessions as agents } from "../model/agents";
import { doing, folderName, isRunning, nameOf } from "../model/terminals";
import { some, span } from "../ui/format";
import { connect, desk, end, focused, rename, show } from "./desk";

type Kind = "wait" | "run" | "";
interface Row {
  id: number | string;
  name: string;
  kind: Kind;
  state: string;
  last: string;
  facts: [name: string, value: string][];
  open: { name: string; run: () => Promise<unknown> | undefined };
  remove: { name: string; run: () => void };
}

const WORDS: Record<Kind, string> = { wait: "Needs you", run: "Running", "": "Ready" };

/** The groups of processes of the agents that wait for an answer. */
const waitingFor = (d: Dashboard) =>
  new Set(agents(d).flatMap(({ state, process }) => (state === "waiting" && process ? [process] : [])));

export function closeTerminal(shown: Shown) {
  const { id, session, inside } = shown;
  const close = () => end(id);
  if (session !== null || inside.free) {
    close().catch((problem: unknown) => {
      say(reason(problem));
    });
    return;
  }
  openWindow({
    kind: "confirm",
    title: `Close ${nameOf(shown, desk.sessions)}?`,
    stops: [inside.program || "What runs in it"],
    button: "Close",
    isGrave: true,
    send: close,
    done: "",
  });
}

function endSession({ id, name, inside, windows, pages }: SessionShown) {
  const stops = [isRunning(inside) ? inside.program : "Its shell"];
  if (windows > 1) stops.push(`What runs in its ${windows - 1} other windows`);
  if (pages > 1) stops.push(`The view of ${some(pages, "terminal")} that show it`);
  openWindow({
    kind: "confirm",
    title: `Delete ${name}?`,
    stops,
    goes: ["The other sessions of tmux"],
    button: "Delete",
    isGrave: true,
    send: () => end(id),
    done: `${name} deleted`,
  });
}

export function Everything(props: { d: Dashboard; onNew: (kind: "no" | "new") => void; onDone: () => void }) {
  const { d } = props;
  const [opened, setOpened] = useState<number | string | null>(null);
  const waits = waitingFor(d);
  const kindOf = (inside: Shown["inside"], processes: number[]): Kind =>
    processes.some((process) => waits.has(process)) ? "wait" : isRunning(inside) ? "run" : "";
  const front = focused();

  const terminals = desk.terminals.map((shown): Row => {
    const { inside } = shown;
    const session = desk.sessions.find(({ id }) => id === shown.session);
    const kind = kindOf(inside, session?.processes ?? [inside.process]);
    const facts: Row["facts"] = inside.folder ? [["Folder", folderName(inside.folder)]] : [];
    if (session) facts.push(["Session", session.name]);
    if (shown.account !== desk.accounts[0]) facts.push(["Account", shown.account]);
    facts.push(["Open for", span(Math.max(0, d.now - shown.since))]);
    return {
      id: shown.id,
      name: nameOf(shown, desk.sessions),
      kind,
      state: WORDS[kind],
      last: [session && "tmux", doing(inside)].filter(Boolean).join(", ") || "…",
      facts,
      open: {
        name: "Show",
        run: () => {
          show(shown.id);
          return undefined;
        },
      },
      remove: {
        name: "Close",
        run: () => {
          closeTerminal(shown);
        },
      },
    };
  });
  const tmux = desk.sessions.map((session): Row => {
    const { inside, windows, pages } = session;
    const kind = kindOf(inside, session.processes);
    const facts: Row["facts"] = inside.folder ? [["Folder", folderName(inside.folder)]] : [];
    facts.push(["Open on", pages ? some(pages, "terminal") : "none"]);
    if (session.account !== desk.accounts[0]) facts.push(["Account", session.account]);
    facts.push(["Started", `${span(Math.max(0, d.now - session.since))} ago`]);
    return {
      id: session.id,
      name: session.name,
      kind,
      state: WORDS[kind],
      last: `${isRunning(inside) ? inside.program : "bash"}, ${some(windows, "window")}`,
      facts,
      open: { name: "Connect", run: () => connect(session) },
      remove: {
        name: "Delete",
        run: () => {
          endSession(session);
        },
      },
    };
  });

  const list = (rows: Row[]) =>
    rows.map((row) => (
      <Item
        key={row.id}
        row={row}
        isFront={row.id === front?.id}
        isOpen={opened === row.id}
        onOpen={() => {
          setOpened(opened === row.id ? null : row.id);
        }}
        onDone={props.onDone}
      />
    ));
  return (
    <div class="plist">
      <h2>
        Terminals
        <Plus
          name="New terminal"
          onClick={() => {
            props.onNew("no");
          }}
        />
      </h2>
      {list(terminals)}
      {!terminals.length && <p>None is open.</p>}
      <h2>
        tmux
        <Plus
          name="New session"
          onClick={() => {
            props.onNew("new");
          }}
        />
      </h2>
      {list(tmux)}
      {!tmux.length && <p>No session runs.</p>}
      <a class="tset" href="#settings">
        Settings
      </a>
    </div>
  );
}

const Plus = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button class="tplus" aria-label={name} title={name} onClick={onClick}>
    <i class="iplus" />
  </button>
);

function Item(props: {
  row: Row;
  isFront: boolean;
  isOpen: boolean;
  onOpen: () => void;
  onDone: () => void;
}) {
  const { row, isFront, isOpen } = props;
  const [name, setName] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const isNaming = name !== null;
  useEffect(() => {
    if (isNaming) field.current?.select();
  }, [isNaming]);
  const fail = (problem: unknown) => {
    say(reason(problem));
  };
  return (
    <div class={isOpen ? "topen" : ""}>
      <button aria-expanded={isOpen} aria-current={isFront} onClick={props.onOpen}>
        <i class={`sign ${row.kind}`} />
        <b>{row.name}</b>
        <small>{row.state}</small>
        <code>{row.last}</code>
      </button>
      {isOpen && (
        <dl>
          {row.facts.map(([fact, value]) => (
            <>
              <dt>{fact}</dt>
              <dd>{value}</dd>
            </>
          ))}
        </dl>
      )}
      {isOpen && name === null && (
        <div class="tacts">
          <button
            class="tmain"
            onClick={() => {
              row.open.run()?.catch(fail);
              props.onDone();
            }}
          >
            {row.open.name}
          </button>
          <button
            onClick={() => {
              setName(row.name);
            }}
          >
            Rename
          </button>
          <button class="tbad" onClick={row.remove.run}>
            {row.remove.name}
          </button>
        </div>
      )}
      {isOpen && name !== null && (
        <form
          class="tacts"
          onSubmit={(event) => {
            event.preventDefault();
            rename(row.id, name.trim()).then(() => {
              setName(null);
            }, fail);
          }}
        >
          <input
            aria-label="New name"
            value={name}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellcheck={false}
            ref={field}
            onInput={({ currentTarget }) => {
              setName(currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") setName(null);
            }}
          />
          <button class="tmain">Save</button>
        </form>
      )}
    </div>
  );
}
