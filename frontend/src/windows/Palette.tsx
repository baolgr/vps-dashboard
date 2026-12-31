/** Everything by its name: the pages, what runs in the terminals, the agents, the commands, and
 * once something is typed, the jobs, the tasks and the budgets. */

import { useEffect, useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { faceId } from "../api/control";
import { store } from "../api/store";
import { chooseTheme, go, openWindow, redraw, view } from "../app/control";
import { backUp, lockTerminals } from "../app/orders";
import { openPalette } from "../app/shortcuts";
import { isNight } from "../app/theme";
import { look, openAgent, sessions } from "../model/agents";
import { tasksOf, taskViews } from "../model/mistral";
import { PAGES, type PageName } from "../model/pages";
import { doing, nameOf } from "../model/terminals";
import { desk, use } from "../terminal/desk";
import { newTerminal } from "../terminal/New";
import { openTerminal } from "../terminal/wishes";
import { Name } from "../ui/marks";

interface Entry {
  name: string;
  /** Said at the end of the line. */
  kind: string;
  /** Also searched. */
  more?: string;
  run: () => void;
}

const page =
  (id: PageName, item: string | null = null) =>
  () => {
    go({ page: id, item, reading: false });
  };

function entries(d: Dashboard): Entry[] {
  const { commands, folder } = d.settings;
  return [
    ...desk.terminals.map((shown) => ({
      name: nameOf(shown, desk.sessions),
      kind: "Terminal",
      more: doing(shown.inside),
      run: () => {
        openTerminal({ do: "show", id: shown.id });
      },
    })),
    ...desk.sessions.map(({ id, name, inside }) => ({
      name,
      kind: "tmux",
      more: doing(inside),
      run: () => {
        openTerminal({ do: "join", id });
      },
    })),
    ...sessions(d).flatMap((session) => {
      const open = openAgent(session);
      const { name, type, state } = session;
      if (!open || state === "closed") return [];
      return [{ name, kind: `${type}, ${look(state).word.toLowerCase()}`, run: open }];
    }),
    ...commands.map(({ name, text, runs }) => ({
      name,
      kind: "Command",
      more: text,
      run: () => {
        openTerminal({ do: "write", text, runs });
      },
    })),
    {
      name: "New terminal",
      kind: "Action",
      run: () => {
        openTerminal({ do: "start", name: "", text: "", runs: false, folder });
      },
    },
    {
      name: "New tmux session",
      kind: "Action",
      run: () => {
        page("terminal")();
        newTerminal(folder, "new");
      },
    },
    {
      name: "New Mistral task",
      kind: "Action",
      run: () => {
        openWindow({ kind: "task" });
      },
    },
    {
      name: "New budget",
      kind: "Action",
      run: () => {
        openWindow({ kind: "budget", name: null });
      },
    },
    { name: "Back up now", kind: "Action", run: () => void backUp() },
    {
      name: "Lock the terminals",
      kind: "Action",
      run: () => {
        lockTerminals(faceId());
      },
    },
    {
      name: isNight() ? "Colours of the day" : "Colours of the night",
      kind: "Action",
      run: () => {
        chooseTheme(isNight() ? "light" : "dark");
      },
    },
    ...PAGES.map(({ id, name }) => ({ name, kind: "Page", run: page(id) })),
    { name: "Settings", kind: "Page", run: page("settings") },
  ];
}

/** There can be hundreds of them: they only come when they are asked for. */
export function things(d: Dashboard): Entry[] {
  const { jobs = [], campaigns = [] } = d.cluster.data ?? {};
  return [
    ...jobs.map(({ id, name, state, campaign }) => ({
      name,
      kind: `Job, ${state}`,
      more: `${campaign} ${id}`.trim(),
      run: page("cluster", id),
    })),
    ...taskViews(tasksOf(d, store.tasks), d.alerts).map(({ id, title, step, word }) => ({
      name: title,
      kind: `Task, ${step === "you" ? "to review" : word.toLowerCase()}`,
      more: id,
      run: page("mistral", id),
    })),
    ...campaigns.map(({ name }) => ({
      name,
      kind: "Budget",
      run: () => {
        openWindow({ kind: "budget", name });
      },
    })),
  ];
}

/** Every word is somewhere; those whose name starts with it come first. */
export function found<Item extends Pick<Entry, "name" | "kind" | "more">>(
  all: Item[],
  text: string,
): Item[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const [first = ""] = words;
  const rank = ({ name }: Item) => {
    const low = name.toLowerCase();
    if (low.startsWith(first)) return 0;
    if (low.includes(` ${first}`)) return 1;
    return low.includes(first) ? 2 : 3;
  };
  const isGood = ({ name, kind, more = "" }: Item) => {
    const whole = `${name} ${kind} ${more}`.toLowerCase();
    return words.every((word) => whole.includes(word));
  };
  return all.filter(isGood).sort((a, b) => rank(a) - rank(b));
}

export function Palette({ d }: { d: Dashboard }) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => use(false), []);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const shown = found([...entries(d), ...(text.trim() ? things(d) : [])], text);
  const place = Math.min(at, shown.length - 1);
  const act = (entry: Entry | undefined) => {
    if (!entry) return;
    openPalette(false);
    view.quick = null;
    entry.run();
    redraw();
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        act(shown[place]);
      }}
    >
      <input
        autofocus // by its window, during the press: a phone only opens its keyboard then
        id="palette-title"
        aria-label="Search"
        placeholder="A page, a job, a task, a command"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={shown.length ? `palette-${place}` : undefined}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellcheck={false}
        value={text}
        onInput={({ currentTarget }) => {
          setText(currentTarget.value);
          setAt(0);
        }}
        onKeyDown={(event) => {
          const by = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (!by || !shown.length) return;
          event.preventDefault();
          setAt((place + by + shown.length) % shown.length);
        }}
      />
      <ul id="palette-list" role="listbox" ref={list}>
        {shown.map((entry, i) => (
          <li
            key={`${entry.kind} ${entry.name} ${i}`}
            id={`palette-${i}`}
            role="option"
            aria-selected={i === place}
            onPointerMove={() => {
              if (i !== at) setAt(i);
            }}
            onClick={() => {
              act(entry);
            }}
          >
            <b>
              <Name text={entry.name} />
            </b>
            {entry.more && <code>{entry.more}</code>}
            <small>{entry.kind}</small>
          </li>
        ))}
        {!shown.length && <li class="none">Nothing has this name.</li>}
      </ul>
    </form>
  );
}
