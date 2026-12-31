/** The data of the page: written in it by the server, then read again while someone looks. */

import type {
  AgentData,
  AlertView,
  ClusterData,
  MistralData,
  Preferences,
  ServerData,
  SourceState,
  SourceView,
  State,
} from "./types";

export interface Reading<Data> {
  state: SourceState;
  error: string | null;
  /** The last good data: kept when the source does not answer any more. */
  data: Data | null;
  at: number | null;
  tag: string;
}

export interface Dashboard {
  /** Seconds, on the clock of the server. */
  now: number;
  cluster: Reading<ClusterData>;
  mistral: Reading<MistralData>;
  server: Reading<ServerData>;
  /** Every other source is a type of agent, by its name. */
  agents: Record<string, Reading<AgentData>>;
  alerts: AlertView[];
  /** What the user has chosen in the Settings page. */
  settings: Preferences;
  /** The page does not reach the server any more. */
  offline: boolean;
  /** It does, and the server does not let this device in any more. */
  refused: boolean;
}

export const tags = (dashboard: Dashboard | null) =>
  dashboard ? readings(dashboard).map((reading) => reading.tag) : [];

export const readings = (d: Dashboard): Reading<unknown>[] => [
  d.cluster,
  d.mistral,
  d.server,
  ...Object.values(d.agents),
];

/** The server does not send again the data that the page already has. */
export function merge(state: State, last: Dashboard | null): Dashboard {
  const known = new Map(last && readings(last).map((reading) => [reading.tag, reading.data]));
  const reading = (view: SourceView | undefined): Reading<never> => ({
    state: view?.state ?? "missing",
    error: view?.error ?? null,
    data: ((view?.same ? known.get(view.tag) : view?.data) ?? null) as never,
    at: view?.data_at ?? null,
    tag: view?.tag ?? "",
  });
  const { cluster, mistral, server, ...agents } = state.sources;
  return {
    now: state.now,
    cluster: reading(cluster),
    mistral: reading(mistral),
    server: reading(server),
    agents: Object.fromEntries(
      Object.entries(agents).map(([name, view]) => [name, reading(view)]),
    ),
    alerts: state.alerts,
    settings: state.settings,
    offline: false,
    refused: false,
  };
}

/** The server writes the first state in the page. */
export function firstState(): State | null {
  const block = document.getElementById("state");
  const text = block?.textContent ?? "";
  block?.remove();
  return text.startsWith("{") ? (JSON.parse(text) as State) : null;
}

/** A connection that is lost while the device sleeps often stays silent instead of failing. */
export const ask = (path: string, seconds: number, method = "GET") =>
  fetch(path, { method, signal: AbortSignal.timeout(seconds * 1000) });

export async function read(path: string): Promise<unknown> {
  const response = await ask(path, 20);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}
