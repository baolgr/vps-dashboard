/** Before the terminals: a face or a finger, once for the time that the settings say. */

import { useEffect, useState } from "preact/hooks";
import type { Challenge, Unlocked } from "../api/types";
import { ask, faceId, reason, run } from "../api/control";
import { openWindow } from "../app/control";
import { some } from "../ui/format";
import { PasskeySetup } from "../windows/Window";
import { unlocked } from "./desk";
import { keepPass } from "./link";

/** A number asked more than an hour ago is not accepted any more. */
const FRESH = 25 * 60_000;

export const deviceName = () =>
  /iPhone|iPad|Android/.exec(navigator.userAgent)?.[0] ??
  (/Mac/.test(navigator.userAgent) ? "Mac" : "Computer");

export function Unlock({ hours }: { hours: number }) {
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [error, setError] = useState("");
  const [isBusy, setBusy] = useState(false);
  const [turn, setTurn] = useState(0);

  // Asked before the press: Face ID only opens during one.
  useEffect(() => {
    const get = () => {
      if (document.hidden) return;
      ask("challenge", {}).then(setChallenge, (problem: unknown) => {
        setError(reason(problem));
      });
    };
    get();
    const timer = setInterval(get, FRESH);
    document.addEventListener("visibilitychange", get);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", get);
    };
  }, [turn]);

  const open = async () => {
    if (isBusy) return;
    if (!challenge) {
      setTurn(turn + 1);
      return;
    }
    if (!challenge.passkeys.length) {
      const ready = () => {
        setTurn(turn + 1);
        openWindow(null);
      };
      openWindow({
        kind: "form",
        form: () => <PasskeySetup challenge={challenge} onReady={ready} />,
      });
      return;
    }
    setBusy(true);
    setError("");
    try {
      const args = { device: deviceName() };
      keepPass((await run("terminal.unlock", args, challenge)) as Unlocked);
      unlocked();
    } catch (problem) {
      setError(reason(problem));
      setTurn(turn + 1);
    }
    setBusy(false);
  };

  return (
    <div class="tlock">
      <i class="lock" aria-hidden="true" onClick={() => void open()} />
      <h2>The terminals are locked</h2>
      <p>
        {faceId()} opens them on this device for {some(hours, "hour")}.
      </p>
      <button class="main" disabled={isBusy} onClick={() => void open()}>
        {isBusy && <i class="busy" />}
        <span>Open with {faceId()}</span>
      </button>
      <p class="oops" role="alert">
        {error}
      </p>
    </div>
  );
}
