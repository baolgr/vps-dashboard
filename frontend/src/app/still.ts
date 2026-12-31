/** When nothing moves: the user has asked for it, nobody looks, or the browser has just made the
 * movement itself. */

export const isCalm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let isMade = false;
/** The finger that goes back has already brought the page before: ours would be a second time.
 * https://developer.mozilla.org/docs/Web/API/PopStateEvent/hasUAVisualTransition */
export function atOnce(change: () => void) {
  isMade = true;
  try {
    change();
  } finally {
    isMade = false;
  }
}

export const isStill = () => isMade || document.hidden || isCalm();

let movesUntil = 0;
/** Something will move during so many milliseconds. */
export function moves(time: number) {
  movesUntil = Math.max(movesUntil, performance.now() + time);
}
export const isMoving = () => performance.now() < movesUntil;

/** As fast as the finger, then slower and slower: the movement of iOS. */
export const SPRING = "cubic-bezier(.32,.72,0,1)";
