/** Two shortcuts on every page: ⌘K, everything by its name; ⌃`, a terminal from the top. */

import { redraw, view } from "./control";

export function openPalette(isOpen: boolean) {
  view.hasPalette = isOpen;
  redraw();
}

/** The key under Escape: its letter depends on the country. */
const isCorner = ({ code, key }: KeyboardEvent) =>
  code === "Backquote" || code === "IntlBackslash" || key === "`";

export function toggleQuick() {
  if (view.route.page === "terminal") return;
  view.quick = view.quick === "open" ? "leaving" : "open";
  redraw();
}

export function listenToShortcuts() {
  // Before the terminal, which takes nearly every key.
  addEventListener(
    "keydown",
    (event) => {
      const isPalette = event.metaKey && !event.shiftKey && event.key.toLowerCase() === "k";
      const isQuick = event.ctrlKey && !event.metaKey && !event.altKey && isCorner(event);
      if (!isPalette && !isQuick) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || view.window) return;
      if (isPalette) openPalette(!view.hasPalette);
      else toggleQuick();
    },
    true,
  );
}
