import type { Building } from "../city/city";

export type PageName = "home" | Building | "history" | "terminal" | "settings";

export const PAGES: { id: PageName; name: string }[] = [
  { id: "home", name: "Home" },
  { id: "cluster", name: "Cluster" },
  { id: "mistral", name: "Mistral" },
  { id: "agents", name: "Agents" },
  { id: "server", name: "Server" },
  { id: "history", name: "History" },
  { id: "terminal", name: "Terminal" },
];

/** Not in the navigation: its gear is at the end of each page. */
const SETTINGS = { id: "settings", name: "Settings" } as const;
const ALL = [...PAGES, SETTINGS];

export const pageName = (id: string) => ALL.find((page) => page.id === id)?.name ?? id;

/** The parts of History, in their order. The first one has no name in the address. */
export const TABS = [
  { id: "alerts", name: "Alerts" },
  { id: "jobs", name: "Jobs" },
  { id: "actions", name: "Commands" },
] as const;
export type Tab = (typeof TABS)[number]["id"];

export const tabOf = (item: string | null): Tab =>
  TABS.find(({ id }) => id === item)?.id ?? "alerts";

export interface Route {
  page: PageName;
  /** The job, the task or the server to open. */
  item: string | null;
  /** Its long text is open above the page. */
  reading: boolean;
}

/** "#mistral/c0055/read" */
export function parseRoute(hash: string): Route {
  const [page, item, reading] = hash.replace(/^#/, "").split("/").map(decoded);
  const known = ALL.find(({ id }) => id === page);
  if (!known) return { page: "home", item: null, reading: false };
  return { page: known.id, item: item || null, reading: reading === "read" };
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part; // written by hand
  }
}

export function hashOf({ page, item, reading }: Route): string {
  const parts = [page, ...(item ? [encodeURIComponent(item)] : []), ...(reading ? ["read"] : [])];
  return "#" + parts.join("/");
}
