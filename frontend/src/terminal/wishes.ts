/** What another page asks of the terminals. Their code is only read when somebody needs it. */

import { go } from "../app/control";

export type Wish =
  | { do: "show"; id: number }
  | { do: "join"; id: string }
  /** In the terminal in front when its shell waits, or in a new one. */
  | { do: "write"; text: string; runs: boolean }
  | {
      do: "start";
      name: string;
      account?: string;
      folder?: string;
      text: string;
      runs: boolean;
      /** If this program still runs in a known terminal, that one is shown instead. */
      process?: number;
    };

export const terminals = () => import("./desk");

export function openTerminal(wish: Wish) {
  void terminals().then((desk) => {
    desk.wish(wish);
  });
  go({ page: "terminal", item: null, reading: false });
}
