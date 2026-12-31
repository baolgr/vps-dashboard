/** Code that only comes when somebody needs it. */

import type { ComponentType } from "preact";
import { redraw } from "../app/control";
import { hasUnsent } from "../app/unsent";

/** Milliseconds between two tries, and the age of a page that may be loaded again: never twice in a
 * row. */
const [AGAIN, OLD] = [3000, 60_000];

/** A page that has stayed open may ask for a file that left with its version, and some browsers never
 * ask again for one that has failed: only a new page has it.
 * https://github.com/whatwg/html/issues/6768 */
async function loadPage() {
  if (performance.now() < OLD || hasUnsent()) return;
  const { ok } = await fetch("/", { cache: "no-store" });
  if (ok) location.reload();
}

/** `null` while it comes. */
export function later<Props>(load: () => Promise<ComponentType<Props>>) {
  let ready: ComponentType<Props> | null = null;
  let isAsked = false;
  let hasFailed = false;
  return (): ComponentType<Props> | null => {
    if (!isAsked) {
      isAsked = true;
      load().then(
        (found) => {
          ready = found;
          redraw();
        },
        () => {
          if (hasFailed) loadPage().catch(() => undefined); // still no connection
          hasFailed = true;
          setTimeout(() => {
            isAsked = false;
            redraw();
          }, AGAIN);
        },
      );
    }
    return ready;
  };
}
