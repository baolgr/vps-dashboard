/** The small windows that ask before a command leaves. */

import { Fragment, type ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { addPasskey, ask, faceId, reason } from "../api/control";
import type { Challenge } from "../api/types";
import { finish, openWindow, say, view, type Confirm, type Window as Shown } from "../app/control";
import { fieldInUse } from "../app/keyboard";
import { Modal } from "../app/Modal";
import { useAnswer } from "./answer";
import { CopyButton } from "../text/TextBlock";
import { BudgetForm } from "./BudgetForm";
import { Retry } from "./Retry";
import { TaskForm } from "./TaskForm";

const close = () => {
  openWindow(null);
};

export const Windows = ({ d }: { d: Dashboard }) => (
  <Modal class="win" title="window-title" content={view.window} isForm onClose={close}>
    {/* One that takes the place of another, from the search, starts afresh. */}
    {(shown) => <Fragment key={shown}>{contentOf(shown, d)}</Fragment>}
  </Modal>
);

function contentOf(shown: Shown, d: Dashboard): ComponentChildren {
  if (shown.kind === "confirm") return <Question confirm={shown} />;
  if (shown.kind === "retry") return <Retry d={d} job={shown.job} />;
  if (shown.kind === "budget") return <BudgetForm d={d} name={shown.name} />;
  if (shown.kind === "form") return shown.form();
  return <TaskForm />;
}

export const Title = ({ children }: { children: ComponentChildren }) => (
  <h2 id="window-title" tabIndex={-1} autofocus>
    {children}
  </h2>
);

/** The buttons, over the end of what is seen of the window: it is told their height, `--ends`, and the
 * field that is being written never stays behind them. Also whether it is all seen: a finger then has
 * nothing to scroll. */
export function Ends({ children }: { children: ComponentChildren }) {
  const ends = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ends.current;
    const around = box?.closest("dialog");
    if (!box?.parentElement || !around) return;
    const isWhole = new ResizeObserver(() => {
      around.classList.toggle("whole", around.scrollHeight <= around.clientHeight);
    });
    isWhole.observe(box.parentElement);
    isWhole.observe(around);
    const resized = new ResizeObserver(() => {
      around.style.setProperty("--ends", `${box.offsetHeight}px`);
      const field = fieldInUse();
      if (!field) return;
      const [own, seen] = [field.getBoundingClientRect(), around.getBoundingClientRect()];
      // Not one that the finger has sent away.
      if (own.bottom > seen.top && own.top < seen.bottom) field.scrollIntoView({ block: "nearest" });
    });
    resized.observe(box);
    return () => {
      isWhole.disconnect();
      resized.disconnect();
    };
  }, []);
  return (
    <div class="ends" ref={ends}>
      {children}
    </div>
  );
}

function Question({ confirm }: { confirm: Confirm }) {
  const { title, text, stops = [], goes = [] } = confirm;
  return (
    <Sender {...confirm}>
      <Title>{title}</Title>
      {text && <p>{text}</p>}
      {(stops.length > 0 || goes.length > 0) && (
        <div class="fate">
          <Fate name="Stops" kind="stop" items={stops} />
          <Fate name="Goes on" kind="on" items={goes} />
        </div>
      )}
    </Sender>
  );
}

const Fate = ({ name, kind, items }: { name: string; kind: string; items: string[] }) =>
  items.length > 0 ? (
    <div class={kind}>
      <h3>{name}</h3>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  ) : null;

export interface Sending {
  button: string;
  keep?: string;
  isGrave?: boolean;
  isSigned?: boolean;
  /** What is written cannot be sent yet. */
  isBlocked?: boolean;
  /** Above the buttons: what the server thinks of what is written. */
  status?: Status | null;
  /** Before anything is sent. `false`: the window says what is wrong. */
  isReady?: () => boolean;
  send: (challenge: Challenge | null) => Promise<unknown>;
  /** What was written is not wanted any more. */
  onCancel?: () => void;
  done: string;
  mark?: [id: string, words: string];
  /** At the other end of the line of buttons. */
  aside?: ComponentChildren;
}

export interface Status {
  kind: "doing" | "good" | "warn" | "bad";
  words: string;
}

const TONES = { doing: "", good: "tg", warn: "tw", bad: "tb" };

/** What the window says, then its buttons. It stays open until the server has answered. */
export function Sender(props: Sending & { children: ComponentChildren }) {
  const { isSigned = false, isGrave, send } = props;
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [turn, setTurn] = useState(0);
  const [needsPasskey, setNeedsPasskey] = useState(false);

  // Asked before the button is pressed: Face ID only opens during a press. A number is used once.
  const { answer, isNew, problem } = useAnswer(() => ask("challenge", {}), isSigned ? turn : null);
  const challenge = isNew ? answer : null;

  if (needsPasskey && challenge) {
    return (
      <PasskeySetup
        challenge={challenge}
        onReady={() => {
          setTurn(turn + 1);
          setNeedsPasskey(false);
        }}
      />
    );
  }

  const press = async () => {
    if (props.isReady?.() === false) return;
    if (isSigned && challenge && !challenge.passkeys.length) {
      setNeedsPasskey(true);
      return;
    }
    setBusy(true);
    setError("");
    const from = view.window;
    try {
      const said = await send(isSigned ? challenge : null);
      finish(typeof said === "string" ? { done: said } : props, from);
    } catch (problem) {
      if (view.window !== from) say(`${props.button}: ${reason(problem)}`); // closed since
      setError(reason(problem));
      setBusy(false);
      setTurn(turn + 1);
    }
  };
  const isWaiting = props.status?.kind === "doing" || props.status?.kind === "bad";
  return (
    <form
      class="wb"
      onSubmit={(event) => {
        event.preventDefault();
        void press();
      }}
    >
      {props.children}
      <Ends>
        <p class="oops" role="alert">
          {error || (isSigned && problem)}
        </p>
        {(props.status ?? isSigned) && (
          <p class="face" role="status">
            {props.status && (
              <span class={TONES[props.status.kind]}>
                {props.status.kind === "doing" && <i class="busy" />}
                {props.status.words}
              </span>
            )}{" "}
            {isSigned && !isWaiting && `${faceId()} will be asked.`}
          </p>
        )}
        {props.aside}
        <button
          type="button"
          class="soft"
          onClick={() => {
            props.onCancel?.();
            close();
          }}
        >
          {isBusy ? "Close" : (props.keep ?? "Cancel")}
        </button>
        <button
          class={isGrave ? "main grave" : "main"}
          disabled={isBusy || props.isBlocked || (isSigned && !challenge)}
        >
          {isBusy ? <i class="busy" /> : null}
          <span>{props.button}</span>
        </button>
      </Ends>
    </form>
  );
}

const ACCEPT = "sudo bash /opt/vps-dashboard/current/passkey.sh";

/** Once, for all the devices of the same iCloud account. */
export function PasskeySetup(props: { challenge: Challenge; onReady: (next: Challenge) => void }) {
  const { challenge, onReady } = props;
  const [command, setCommand] = useState("");
  const [error, setError] = useState("");
  const make = async () => {
    try {
      setError("");
      setCommand(`${ACCEPT} ${await addPasskey(challenge)}`);
    } catch (problem) {
      setError(reason(problem));
    }
  };
  const check = async () => {
    try {
      setError("");
      const next = await ask("challenge", {});
      if (next.passkeys.length > challenge.passkeys.length) onReady(next);
      else setError("Not accepted yet. Look at what the terminal says.");
    } catch (problem) {
      setError(reason(problem));
    }
  };
  return (
    <div class="wb">
      <Title>Set up {faceId()}</Title>
      <p>
        {command
          ? "Type this in a terminal of the server, once. It says that this passkey is yours."
          : "This command needs your face or your finger. The passkey is made here, then accepted in a terminal of the server. Your iPhone and your Mac share it."}
      </p>
      {command && (
        <div class="cmd">
          <pre tabIndex={0}>
            <span>{command}</span>
          </pre>
          <CopyButton text={command} />
        </div>
      )}
      <Ends>
        <p class="oops" role="alert">
          {error}
        </p>
        <button class="soft" onClick={close}>
          Not now
        </button>
        {command ? (
          <button class="main" onClick={() => void check()}>
            It is done
          </button>
        ) : (
          <button class="main" onClick={() => void make()}>
            Set it up
          </button>
        )}
      </Ends>
    </div>
  );
}
