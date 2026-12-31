/** The words about a terminal, or a session of tmux. */

import type { Inside, SessionShown, Shown } from "../api/types";

export const folderName = (path: string) =>
  /^\/(home\/[^/]+|root)$/.test(path) ? "~" : path.replace(/^\/home\/[^/]+/, "~");

export function nameOf(shown: Shown, sessions: SessionShown[]): string {
  const session = sessions.find(({ id }) => id === shown.session);
  if (shown.name) return shown.name;
  if (session) return session.name;
  const { program, free, folder } = shown.inside;
  if (program && !free) return program;
  return folderName(folder).split("/").at(-1) || "Terminal";
}

/** What it does: "claude, ~/projects/notes". Nothing while it is not known. */
export const doing = ({ program, folder, free }: Inside): string =>
  [free ? "" : program, folderName(folder)].filter(Boolean).join(", ");

export const isRunning = ({ free, program }: Inside) => !free && !!program;
