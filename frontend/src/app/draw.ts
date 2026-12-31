/** One drawing at a time. In the middle of another one, Preact makes some parts twice, and the ones on
 * the screen never change again. What runs there may ask for one: an effect opens a connection, and
 * its state is shown. */

import { options } from "preact";

const waiting: (() => void)[] = [];
let isDrawing = false;

/** Now, or once the drawing that has begun is over. */
export function inTurn(draw: () => void) {
  waiting.push(draw);
  if (isDrawing) return;
  isDrawing = true;
  try {
    for (let next = waiting.shift(); next; next = waiting.shift()) next(); // one may ask for another
  } finally {
    isDrawing = false;
  }
}

/** How Preact asks to draw what a part has changed by itself. */
const how: { debounceRendering?: ((draw: () => void) => void) | undefined } = options;

/** Once the press is over. */
how.debounceRendering = (draw) => {
  queueMicrotask(() => {
    inTurn(draw);
  });
};

/** Draws what `change` sets now, and not once the press is over. */
export function drawNow(change: () => void) {
  const before = how.debounceRendering;
  const asked: (() => void)[] = [];
  // Another function: Preact then asks again for what was already waiting.
  how.debounceRendering = (draw) => {
    asked.push(draw);
  };
  try {
    change();
    for (const draw of asked) inTurn(draw); // one may ask for another
  } finally {
    how.debounceRendering = before;
  }
}
