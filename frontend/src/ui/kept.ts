/** What the user has opened on a page: it goes in the history of the browser with the place of the
 * page, so that the way back finds the same thing. */

interface Kept {
  open: string[];
  longer: [id: string, more: number][];
}

let open = new Set<string>();
/** The lists made longer: the number of rows added. */
let longer = new Map<string, number>();

export const isOpened = (id: string) => open.has(id);
export function setOpened(id: string, value: boolean) {
  if (value) open.add(id);
  else open.delete(id);
  write();
}

export const lengthOf = (id: string) => longer.get(id) ?? 0;
export function setLength(id: string, more: number) {
  longer.set(id, more);
  write();
}

export const keep = (): Kept => ({ open: [...open], longer: [...longer] });

/** At once: nothing tells the page that the button "Back" of the browser is about to be used. */
function write() {
  history.replaceState({ ...(history.state as object | null), kept: keep() }, "");
}

/** Another page starts with nothing opened. */
export function restore(kept: Kept | undefined) {
  open = new Set(kept?.open);
  longer = new Map(kept?.longer);
}

export type { Kept };
