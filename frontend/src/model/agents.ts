import type { Dashboard } from "../api/dashboard";
import type { Session, SessionState } from "../api/types";
import { capital, listed, some } from "../ui/format";
import { openTerminal, type Wish } from "../terminal/wishes";
import type { Title } from "./cluster";

/** lost: this type of agent does not answer, and another one does. */
export type SessionStep = SessionState | "lost";

export interface SessionView extends Omit<Session, "state"> {
  type: string;
  /** The name of its collector: unlike the type, it does not come from its data. */
  source: string;
  state: SessionStep;
  /** Its last known state. */
  was: SessionState;
}

export const STATES: { state: SessionStep; title: string; word: string; swatch: string }[] = [
  { state: "waiting", title: "Waiting for you", word: "Needs you", swatch: "you" },
  { state: "working", title: "Working", word: "Working", swatch: "work" },
  { state: "open", title: "Open", word: "Open", swatch: "open" },
  { state: "idle", title: "Idle", word: "Idle", swatch: "idle" },
  { state: "lost", title: "No answer", word: "No news", swatch: "idle" },
  { state: "closed", title: "Closed", word: "Closed", swatch: "idle" },
];

const rank = (state: SessionStep) => STATES.findIndex((known) => known.state === state);

export const look = (state: SessionStep) =>
  STATES.find((known) => known.state === state) ?? { title: state, word: state, swatch: "idle" };

/** The types of agents that do not answer, when others do. When none does, the whole page is old. */
export function lostTypes(d: Dashboard): string[] {
  const all = Object.entries(d.agents);
  const lost = all.filter(([, { state }]) => state !== "fresh");
  if (lost.length === all.length) return [];
  return lost.map(([name, { data }]) => data?.type ?? capital(name));
}

/** Every type of agent has already answered. */
export const isKnown = (d: Dashboard) => Object.values(d.agents).every(({ data }) => data);

/** The sessions of every type of agent, those that need the user first. */
export function sessions(d: Dashboard): SessionView[] {
  const lost = lostTypes(d);
  return Object.entries(d.agents)
    .flatMap(([source, { data }]) =>
      (data?.sessions ?? []).map((session): SessionView => {
        const type = data?.type ?? "";
        const isLost = lost.includes(type) && session.state !== "closed";
        return { ...session, type, source, was: session.state, state: isLost ? "lost" : session.state };
      }),
    )
    .sort((a, b) => rank(a.state) - rank(b.state));
}

/** How to reach a session that is in no terminal of the dashboard. The words of the command are
 * written here and the account is chosen here: what a collector says never becomes a command.
 * https://code.claude.com/docs/en/agent-view
 * https://learn.chatgpt.com/docs/developer-commands?surface=cli */
const REACH: Record<string, (session: SessionView) => { text: string } & Partial<Wish>> = {
  claude: ({ id, folder, background, process }) => {
    if (!/^[\w-]{1,80}$/.test(id)) return { text: "" };
    if (background) return { text: `claude attach ${id}`, folder };
    // Open in a window that the dashboard does not have: two windows cannot share it.
    return { text: process ? "" : `claude --resume ${id}`, folder };
  },
  codex: () => ({ text: "codex resume", account: "research" }),
};

/** `null`: this type of agent cannot be opened from here. */
export function openAgent(session: SessionView): (() => void) | null {
  const reach = REACH[session.source];
  if (!reach) return null;
  const { name, process } = session;
  return () => {
    openTerminal({ do: "start", name, process, runs: true, ...reach(session) } as Wish);
  };
}

/** A closed session is told, but it is not one of the sessions any more. */
export const isOpen = (session: SessionView) => session.state !== "closed";

export function agentsTitle(d: Dashboard): Title {
  const list = sessions(d).filter(isOpen);
  const lost = lostTypes(d);
  const waiting = list.filter(({ state }) => state === "waiting").length;
  const need = waiting === 1 ? "needs you" : "need you";
  if (waiting) return { short: `${waiting} ${need}`, long: `${some(waiting, "agent")} ${need}` };
  const working = list.filter(({ state }) => state === "working").length;
  let title = working ? `${working} of ${list.length} working` : "None working";
  if (lost.length) title = `No answer from ${listed(lost)}`; // nobody knows how many work
  return { short: title, long: title };
}
