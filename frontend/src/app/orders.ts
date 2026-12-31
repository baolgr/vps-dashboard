/** The commands that do not need a page of their own. */

import { reason, run } from "../api/control";
import { finish, openWindow, say } from "./control";

/** Harmless and useful at any time: no question asked. */
export async function backUp(): Promise<void> {
  try {
    await run("backup.start", {});
    finish({ done: "The backup has started", mark: ["backup", "in progress"] });
  } catch (problem) {
    say(reason(problem));
  }
}

export function lockTerminals(face: string, then: () => void = () => undefined) {
  openWindow({
    kind: "confirm",
    title: "Lock the terminals?",
    text: `Each device will ask for ${face} again. What runs in the terminals goes on.`,
    button: "Lock",
    send: () => run("access.lock", {}).then(then),
    done: "Terminals locked",
  });
}
