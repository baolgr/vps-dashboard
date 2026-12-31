/** What a phone adds under the terminal. To read, a row of keys; to write, a real field of the
 * phone, whose kind follows the program in front: see `situationOf`. */

import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { reason, Refused } from "../api/control";
import type { Key, Reader, Saved, Shown } from "../api/types";
import { say } from "../app/control";
import { hideKeyboard } from "../app/keyboard";
import { useFading } from "../app/glide";
import { TWICE, useAway } from "../app/touch";
import { holdsText } from "../app/unsent";
import { situationOf, suggest, typedAfterPrompt, type Situation } from "./ask";
import { desk, onRead, pastOf, screenOf, sendPicture, terminalOf, wish, write } from "./desk";
import { MODS, type Press } from "./engine";
import { KeyFace, Sign } from "./icons";
import { BACKSPACE, ENTER, PHONE_KEYS, pressOf, SHIFT_TAB, typed, type PhoneKey } from "./keys";
import { asJpeg } from "./picture";
import { capital } from "../ui/format";

/** When a key is held: milliseconds before it repeats, then between two times. */
const [HOLD, REPEAT] = [380, 70];
/** Between two looks at the screen while a program prints. */
const LOOK = 120;
/** The longest that the shell may take to complete a word. */
const COMPLETES = 2500;
/** After which the page says that it still waits for the server. */
const LATE = 400;
/** Without a letter, before the field becomes another one. */
const STILL = 600;
/** In the field that sends each key: without a letter, a phone says nothing of the erase key. */
const BAIT = "x";

/** What the keys of a real keyboard do while a line is written, as those of the row. */
const HARD: Record<string, Key> = { Tab: "tab", Escape: "esc", ArrowUp: "up", ArrowDown: "down" };

const READING: Situation = { field: "line", isShell: false, answers: [], question: "", program: "" };

function look(shown: Shown): Situation {
  const screen = screenOf(shown.id);
  if (!screen) return READING;
  const { terminal } = screen;
  return situationOf({
    inside: shown.inside,
    isTmux: shown.session !== null,
    isWhole: terminal.isWhole,
    line: terminal.lineBeforeCursor(),
    lines: terminal.linesOfScreen(),
  });
}

/** The commands typed before, by account: those of this page, which the shell only writes in its
 * file when it ends, then those of the file. */
const own = new Map<string, string[]>();
const past = new Map<string, string[]>();
const before = (account: string) => [
  ...new Set([...(own.get(account) ?? []), ...(past.get(account) ?? [])]),
];

/** What is written and not sent stays with its terminal, and with who it is for: a message to an agent
 * never becomes a command. */
const drafts = new Map<string, string>();
const draftOf = (id: number, field: Situation["field"]) =>
  `${id} ${field === "message" ? "message" : "line"}`;
holdsText(() => {
  if (desk.state === "ready") {
    for (const draft of drafts.keys()) if (!terminalOf(parseInt(draft))) drafts.delete(draft);
  }
  return drafts.size > 0;
});

export function Phone(props: {
  shown: Shown;
  keys: Key[];
  commands: Saved[];
  isWriting: boolean;
  onWriting: (isWriting: boolean) => void;
  /** Filled here: a press on the screen also opens the keyboard. */
  writer: RefObject<(() => void) | null>;
}) {
  const { shown, commands, isWriting, onWriting } = props;
  const { id, account } = shown;
  const [isDirect, setDirect] = useState(false);
  const [isControl, setControl] = useState(false);
  const [isSaved, setSaved] = useState(false);
  const [written, setWritten] = useState("");
  const [, setKnown] = useState(0);
  const again = () => {
    setKnown((times) => times + 1);
  };
  const isSending = useRef(false);
  const [isLate, setLate] = useState(false);
  const [isAdding, setAdding] = useState(false);
  /** On its way to the server; then whether it has arrived. */
  const photo = useRef<Promise<boolean> | null>(null);
  const turn = useRef(0); // of Tab and Send: the last one pressed has the field
  const sentAt = useRef(-Infinity);
  const letterAt = useRef(-Infinity);
  const [isAnswered, setAnswered] = useState(false);
  const last = useRef(""); // what is written
  const at = useRef(-1); // in the commands typed before
  const mine = useRef(""); // what was written before going through them
  const line = useRef<HTMLTextAreaElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  const secret = useRef<HTMLInputElement>(null);

  // What is on the screen, looked at a few times a second at most, and at once for another program

  const sight = useRef({ of: null as Shown | null, seen: READING, askedAt: -Infinity });
  const see = () => {
    const { of, seen: old, askedAt } = sight.current;
    const next = look(shown);
    const isSame = JSON.stringify(old) === JSON.stringify(next);
    const isNew = of && old.question !== next.question;
    const seen = isSame ? old : next;
    sight.current = { of: shown, seen, askedAt: isNew ? performance.now() : askedAt };
    return !isSame;
  };
  if (sight.current.of !== shown) see();
  const { seen } = sight.current;
  const looks = useRef(see);
  looks.current = see;
  useEffect(() => {
    let timer = 0;
    const update = () => {
      timer = 0;
      if (looks.current()) again();
    };
    update();
    const stop = onRead((from) => {
      if (from === id) timer ||= window.setTimeout(update, LOOK);
    });
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [id]);

  const screen = screenOf(id);
  /** What the shell already has on its line, from Tab or from another device. `null`: not known. */
  const onLine = () => {
    const here = terminalOf(id); // also after a wait
    if (!screen || !here || !look(here).isShell) return null;
    const { terminal } = screen;
    return terminal.beingTyped() ?? typedAfterPrompt(terminal.lineBeforeCursor());
  };
  /** What is sent takes the place of this line, also when it looks empty: what Tab has just written
   * may still be on its way. */
  const hasLine = () => onLine() !== null;

  const { program } = shown.inside;
  /** Each key leaves at once for one program, but a line that has begun so ends so: the field would
   * only have its end. */
  const direct = useRef({ id, hasBegun: false, isOver: false });
  useEffect(() => {
    setControl(false);
    if (direct.current.id === id && direct.current.hasBegun) {
      direct.current.isOver = true;
      return;
    }
    direct.current = { id, hasBegun: false, isOver: false };
    setDirect(false);
  }, [id, program]);

  useEffect(() => {
    if (!isWriting) return;
    setSaved(false);
    pastOf(account).then(
      (lines) => {
        past.set(account, lines);
        again();
      },
      () => undefined,
    );
  }, [isWriting, account]);

  /** The field does not become another one under the fingers: the rest of a command would go to the
   * password that is asked, or to vim. And the end of what was begun for one is never for the shell. */
  const now = { id, field: seen.field, program: seen.program, isShell: seen.isShell };
  const inUse = useRef(now);
  const isOther = isWriting && inUse.current.id === id && inUse.current.field !== now.field;
  const still = performance.now() - letterAt.current;
  const isBegun = () =>
    now.field === "line" &&
    ((inUse.current.field === "message" && !!last.current) ||
      (inUse.current.field === "password" && !!secret.current?.value) ||
      (inUse.current.field === "keys" && !!onLine()));
  const isKept = isOther && (still < STILL || isBegun());
  if (!isKept) inUse.current = now;
  useEffect(() => {
    if (!isKept) return;
    const timer = setTimeout(again, still < STILL ? STILL - still : STILL);
    return () => {
      clearTimeout(timer);
    };
  });
  const { field: kind, program: asker, isShell } = inUse.current;
  const field = isDirect && kind !== "password" ? "keys" : kind;
  /** Who must still be there when the text arrives. */
  const to: Reader =
    kind === "password" ? kind : kind === "message" ? "agent" : isShell ? "shell" : "anyone";
  const draft = draftOf(id, kind);
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const fields = { password: secret, message, line, keys: line };
  const readsKeys = useRef(false);
  readsKeys.current = field === "keys";

  // The keyboard of the phone stays open when the focus goes from a field to another at once.
  useLayoutEffect(() => {
    const target = { password: secret, message, line, keys: line }[field].current;
    if (isWriting && target && document.activeElement !== target) {
      target.focus({ preventScroll: true });
    }
    if (line.current) line.current.value = field === "keys" ? BAIT : last.current;
  }, [field, isWriting]);

  const load = useRef(() => {});
  load.current = () => {
    // What the shell has on its line is shown, and is no draft as long as nobody writes.
    fill(drafts.get(draft) ?? ((kind === "line" && isWriting && onLine()) || ""));
  };
  useLayoutEffect(() => {
    load.current();
  }, [draft]);
  // Only now does the field have its width: hidden, it holds one letter a line and looks very high.
  useLayoutEffect(() => {
    for (const place of [line.current, message.current]) if (place) grow(place);
  }, [isWriting, field]);
  // A password goes to who has asked for it, or nowhere.
  useLayoutEffect(() => {
    if (secret.current) secret.current.value = "";
  }, [id, field, asker]);

  // What is sent

  const { answers, question } = seen;
  const type = (keys: Uint8Array | string) => {
    if (!screen?.type(keys)) say("Not connected: nothing was typed.");
    screen?.shower?.toEnd();
  };
  const press = (key: Press) => {
    if (!screen) return;
    const mods = key.mods | (isControl ? MODS.ctrl : 0);
    type(screen.terminal.key({ ...key, mods }));
    if (isControl) setControl(false);
  };

  const fill = (text: string) => {
    last.current = text;
    at.current = -1;
    setWritten(text);
    for (const place of [line.current, message.current]) {
      if (!place || (place === line.current && readsKeys.current)) continue;
      if (place.value !== text) place.value = text;
      grow(place);
    }
  };
  /** What the user writes, or chooses to write. */
  const change = (text: string) => {
    if (text) drafts.set(draftNow.current, text);
    else drafts.delete(draftNow.current);
    fill(text);
  };

  /** What is written only leaves the field once the server has it. */
  const send = async () => {
    const isSecret = to === "password";
    const written = () =>
      isSecret
        ? (secret.current?.value ?? "")
        : draftNow.current === draft
          ? last.current
          : (drafts.get(draft) ?? "");
    // The second press of a double one would send an empty line, which says yes to many questions.
    if (isSending.current || (!written() && performance.now() - sentAt.current < TWICE.time)) return;
    if (isOther && to === "anyone") {
      say("Something else is asked now: nothing was sent.");
      return;
    }
    isSending.current = true;
    turn.current++;
    const late = setTimeout(() => {
      setLate(true);
    }, LATE);
    // A message leaves with the photo that was chosen for it.
    const isWhole = kind !== "message" || !photo.current || (await photo.current);
    const text = written();
    const problem = isWhole
      ? await write(id, text, true, to, hasLine()).then(
          () => "",
          (why: unknown) => reason(why),
        )
      : "The photo did not arrive: nothing was sent.";
    clearTimeout(late);
    setLate(false);
    isSending.current = false;
    if (problem) say(problem);
    else [sentAt.current, letterAt.current] = [performance.now(), -Infinity];
    if (isSecret) {
      // Whoever asked for it may have given up: it stays only for a second try with the same one.
      const now = terminalOf(id);
      const isAsked = !!problem && !!now && look(now).field === "password";
      if (!isAsked && secret.current?.value === text) {
        secret.current.value = "";
        letterAt.current = -Infinity;
      }
      again();
      return;
    }
    if (problem) return;
    // As bash does: a command that starts with a space is not kept.
    if (seen.isShell && /^\S/.test(text)) {
      own.set(account, [text, ...(own.get(account) ?? [])].slice(0, 200));
    }
    if (draftNow.current !== draft) {
      if (drafts.get(draft) === text) drafts.delete(draft);
    } else change(last.current.startsWith(text) ? last.current.slice(text.length) : last.current);
  };

  /** The shell completes what is written, and the field takes the result. */
  const complete = async () => {
    const asked = last.current;
    // The shell would run its first lines; and what is sent leaves first.
    if (!screen || asked.includes("\n") || isSending.current) return;
    const mine = ++turn.current;
    const isTooLate = () =>
      turn.current !== mine || draftNow.current !== draft || last.current !== asked;
    try {
      await write(id, asked, false, to, hasLine());
    } catch (why) {
      say(reason(why));
      return;
    }
    if (isTooLate()) return;
    type("\t");
    // The shell shows what it was given, then sometimes looks for a while.
    const end = Date.now() + COMPLETES;
    let now: string | null;
    do {
      await quiet(id);
      if (isTooLate()) return;
      now = onLine();
      if (now && screen.terminal.isAfterSpace() && !now.endsWith(" ")) now += " ";
    } while (now !== null && (!now || now === asked) && Date.now() < end);
    if (now !== "") change(now ?? "");
  };

  /** Once, and to the question that was read: not to the one that has just taken its place. */
  const answer = (keys: string) => {
    if (see()) again();
    if (performance.now() - sight.current.askedAt < TWICE.time) {
      say("The question has just changed: read it again.");
      return;
    }
    type(keys);
    setAnswered(true);
  };
  useEffect(() => {
    if (!isAnswered) return;
    const timer = setTimeout(() => {
      setAnswered(false);
    }, 2 * TWICE.time);
    return () => {
      clearTimeout(timer);
    };
  }, [isAnswered]);

  /** The commands typed before, and under the last one what was being written. */
  const recall = (by: number) => {
    const lines = before(account);
    const next = Math.max(-1, Math.min(lines.length - 1, at.current + by));
    if (at.current < 0) mine.current = last.current;
    change(lines[next] ?? mine.current);
    at.current = next;
  };

  const pressKey = (key: Key) => {
    const { press: sent } = PHONE_KEYS[key];
    if (key === "ctrl") setControl(!isControl);
    else if (key === "saved") setSaved(!isSaved);
    else if (!sent) return;
    else if (isWriting && field === "line" && !isControl) {
      const place = line.current;
      const caret = place?.selectionStart ?? 0;
      const goTo = (to: number) => place?.setSelectionRange(Math.max(0, to), Math.max(0, to));
      if (key === "tab") void complete();
      else if (key === "up" && seen.isShell) recall(1);
      else if (key === "down" && seen.isShell) recall(-1);
      else if (key === "left" && written) goTo(caret - 1);
      else if (key === "right" && written) goTo(caret + 1);
      else press(sent);
    } else press(sent);
  };

  const runSaved = ({ text, runs }: Saved) => {
    setSaved(false);
    if (runs || !seen.isShell) wish({ do: "write", text, runs });
    else if (isWriting && field === "line") change(text);
    else {
      write(id, text, false, "shell").catch((why: unknown) => {
        say(reason(why));
      });
    }
  };

  const addPhoto = (file: File | undefined) => {
    if (!file) return;
    setAdding(true);
    const mine = asJpeg(file)
      .then((small) => sendPicture(account, small))
      .then(
        (path) => {
          // Another terminal may be there now: it goes with the message that it was chosen for.
          const add = (text: string) => `${text.trimEnd()} ${path} `.trimStart();
          if (draftNow.current === draft) change(add(last.current));
          else drafts.set(draft, add(drafts.get(draft) ?? ""));
          return true;
        },
        (problem: unknown) => {
          say(problem instanceof Refused ? problem.message : "The photo was not sent.");
          return false;
        },
      )
      .finally(() => {
        if (photo.current !== mine) return;
        photo.current = null;
        setAdding(false);
      });
    photo.current = mine;
  };

  // What the keyboard writes

  /** Each letter leaves at once. */
  const onKeys = (place: HTMLTextAreaElement) => {
    const { value } = place;
    place.value = BAIT;
    if (!value) press(BACKSPACE);
    const fresh = value.startsWith(BAIT) ? value.slice(BAIT.length) : value;
    for (const letter of fresh) press(letter === "\n" ? ENTER : typed(letter));
    if (!isDirect || !fresh) return;
    direct.current.hasBegun = !fresh.endsWith("\n");
    if (direct.current.isOver && !direct.current.hasBegun) setKeys(false);
  };
  const setKeys = (isOn: boolean) => {
    direct.current = { id, hasBegun: false, isOver: false };
    setDirect(isOn);
  };

  const onLetter = (event: InputEvent) => {
    if (!isControl || field === "keys" || event.data?.length !== 1) return;
    event.preventDefault();
    press(typed(event.data));
  };

  /** The keys of a real keyboard that write nothing in the field. */
  const onHardKey = (event: KeyboardEvent) => {
    const { key, ctrlKey, metaKey } = event;
    if (event.isComposing) return;
    if (key === "Enter" && field !== "keys") {
      // A message has several lines.
      if (field === "message" && !ctrlKey && !metaKey) return;
      event.preventDefault();
      void send();
      return;
    }
    const name = HARD[key];
    const isLetter = key.length === 1 && !ctrlKey;
    if (isLetter || key === "Enter" || key === "Backspace") return; // the field hears them
    if (field !== "keys") {
      const isFree = field === "line" ? !written.includes("\n") : !written;
      const isArrow = name === "up" || name === "down";
      const isOurs = name ? !isArrow || isFree : ctrlKey && /^[cdlrz]$/i.test(key);
      if (!isOurs) return;
    }
    const sent = pressOf(event);
    if (!sent) return;
    event.preventDefault();
    if (field === "line" && name) pressKey(name);
    else press(sent);
  };

  const begin = () => {
    // During the press itself: a phone only opens its keyboard then.
    fields[field].current?.focus({ preventScroll: true });
    if (field === "line") fill(drafts.get(draft) ?? onLine() ?? "");
    onWriting(true);
  };
  props.writer.current = () => {
    // A program that reads the mouse has already had the press.
    if (field !== "keys" || !screen?.terminal.hasMouse) begin();
  };

  /** "Yes" and "No" take the place of the keys that nobody needs then. */
  const isShort = !isWriting && answers.length > 0 && answers.every(({ name }) => name.length < 5);
  const shownKeys: Key[] = !isWriting
    ? isShort
      ? ["enter", "stop"]
      : props.keys
    : field === "message"
      ? ["esc", "up", "down", "enter", "stop"]
      : ["esc", "tab", "ctrl", "left", "down", "up", "right"];
  const suggested = suggest(before(account), written);
  const hasField = isWriting && field !== "keys";

  return (
    <div
      class={`tkeyb ${isWriting ? "is-writing" : ""}`}
      onFocusOut={({ currentTarget, relatedTarget }) => {
        // It may only go from a field to another one; and another application in front takes it for
        // a while, then gives it back.
        const isHere = (next: EventTarget | null) => next instanceof Node && currentTarget.contains(next);
        if (!isHere(relatedTarget) && !isHere(document.activeElement)) onWriting(false);
      }}
    >
      {isSaved && (
        <SavedMenu
          commands={commands}
          onRun={runSaved}
          onClose={() => {
            setSaved(false);
          }}
        />
      )}
      {answers.length > 0 && !isShort && !isSaved && (
        <div class={`panswers ${answers.some(({ name }) => name.length > 12) ? "long" : ""}`}>
          {answers.map(({ name, keys }, i) => (
            <button
              key={`${question} ${keys}`}
              class={i ? "" : "kon"}
              disabled={isAnswered}
              onMouseDown={stay}
              onClick={() => {
                answer(keys);
              }}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {isWriting && isControl && (
        <div class="chips ctrl">
          {(["stop", "quit", "search", "pause", "clear"] as const).map((key) => (
            <button
              key={key}
              onMouseDown={stay}
              onClick={() => {
                const { press: sent } = PHONE_KEYS[key];
                if (sent) type(screen?.terminal.key(sent) ?? "");
                setControl(false);
              }}
            >
              <b>{PHONE_KEYS[key].name}</b> {key}
            </button>
          ))}
        </div>
      )}
      {isWriting && !isControl && field === "line" && seen.isShell && suggested.length > 0 && (
        <div class="chips">
          {suggested.map((text) => (
            <button
              key={text}
              onMouseDown={stay}
              onClick={() => {
                change(text);
              }}
            >
              {text.startsWith(written) && <i>{written}</i>}
              {text.startsWith(written) ? text.slice(written.length) : text}
            </button>
          ))}
        </div>
      )}
      <form
        class={`pfield as-${field} ${hasField ? "" : "ghost"}`}
        onInputCapture={() => {
          letterAt.current = performance.now();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {field === "message" ? (
          <label class="pside" aria-label="Add a photo" aria-busy={isAdding}>
            {isAdding ? <i class="busy" /> : <Sign name="photo" />}
            <input
              type="file"
              accept="image/*"
              onChange={({ currentTarget }) => {
                addPhoto(currentTarget.files?.[0]);
                currentTarget.value = "";
              }}
            />
          </label>
        ) : (
          field === "line" && (
            <button
              type="button"
              class="pside"
              aria-label="Saved commands"
              onMouseDown={stay}
              onClick={() => {
                setSaved(!isSaved);
              }}
            >
              <Sign name="saved" />
            </button>
          )
        )}
        <textarea
          ref={line}
          class={`pline ${field === "line" ? "" : "ghost"}`}
          rows={1}
          aria-label={field === "keys" ? "Keyboard" : "Command"}
          placeholder={seen.isShell ? "Command" : "Answer"}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellcheck={false}
          enterkeyhint={field === "keys" ? "enter" : "send"}
          tabIndex={isWriting ? 0 : -1}
          onBeforeInput={onLetter}
          onKeyDown={onHardKey}
          onPaste={(event) => {
            if (field !== "keys" || !screen) return;
            event.preventDefault(); // as one text: letter by letter, each of its lines would run
            type(screen.terminal.paste(event.clipboardData?.getData("text/plain") ?? ""));
            direct.current.hasBegun = isDirect;
          }}
          onInput={(event) => {
            if (field !== "keys") change(event.currentTarget.value);
            else if (!event.isComposing) onKeys(event.currentTarget);
          }}
          onCompositionEnd={(event) => {
            if (field === "keys") onKeys(event.currentTarget);
          }}
        />
        <textarea
          ref={message}
          class={field === "message" ? "" : "gone"}
          rows={1}
          aria-label={`Message to ${asker}`}
          placeholder={`Message to ${capital(asker)}`}
          autoCapitalize="sentences"
          autoCorrect="on"
          enterkeyhint="enter"
          onKeyDown={onHardKey}
          onInput={({ currentTarget }) => {
            change(currentTarget.value);
          }}
        />
        <input
          ref={secret}
          class={field === "password" ? "" : "gone"}
          type="password"
          name="password"
          autoComplete="current-password"
          aria-label="Password"
          placeholder="Password"
          enterkeyhint="send"
        />
        <button class="psend" aria-label="Send" aria-busy={isLate} onMouseDown={stay}>
          {isLate ? <i class="busy" /> : <Sign name="send" />}
        </button>
      </form>
      {!(isWriting && field === "password") && (
        <div class="krow">
          {isShort &&
            answers.map(({ name, keys }, i) => (
              <button
                key={`${question} ${keys}`}
                class={i ? "k1 kw" : "k1 kw kon"}
                disabled={isAnswered}
                onClick={() => {
                  answer(keys);
                }}
              >
                {name}
              </button>
            ))}
          {field === "message" && isWriting && (
            <KeyButton
              face={{ name: "⇧tab", words: "Change the mode", press: null }}
              onPress={() => {
                press(SHIFT_TAB);
              }}
            />
          )}
          {shownKeys.map((key) => (
            <KeyButton
              key={key}
              face={PHONE_KEYS[key]}
              isOn={(key === "ctrl" && isControl) || (key === "saved" && isSaved)}
              onPress={() => {
                pressKey(key);
              }}
            >
              <KeyFace name={key} />
            </KeyButton>
          ))}
          {isWriting && (seen.field === "line" || seen.field === "message") && (
            <KeyButton
              face={{ name: "", words: "Send each key at once", press: null }}
              isOn={field === "keys"}
              onPress={() => {
                if (field === "keys" && seen.field === "line") fill(onLine() ?? "");
                inUse.current = now;
                setKeys(field !== "keys");
                again();
              }}
            >
              <Sign name="direct" />
            </KeyButton>
          )}
          {isWriting ? (
            <button
              class="k1"
              aria-label="Hide the keyboard"
              onClick={() => {
                hideKeyboard();
                onWriting(false);
              }}
            >
              <Sign name="down" />
            </button>
          ) : (
            <button
              class={isShort ? "k1" : "k1 kw kon"}
              aria-label="Write"
              onClick={begin}
            >
              <Sign name="board" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SavedMenu(props: {
  commands: Saved[];
  onRun: (saved: Saved) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useAway(box, props.onClose, "[aria-label='Saved commands']");
  useFading(box);
  return (
    <div class="psaved" role="menu" aria-label="Saved commands" ref={box}>
      {props.commands.map((saved) => (
        <button
          key={saved.name}
          role="menuitem"
          onMouseDown={stay}
          onClick={() => {
            props.onRun(saved);
          }}
        >
          <b>{saved.name}</b>
          <code>{saved.text}</code>
        </button>
      ))}
      {!props.commands.length && <p>None yet. They are written in the settings.</p>}
      <a href="#settings">Change them</a>
    </div>
  );
}

/** The focus stays in the field, and the keyboard stays open. */
const stay = (event: Event) => {
  event.preventDefault();
};

/** As high as its text. Measured flat, it would give its place to the terminal for an instant, which
 * is enough to scroll it: the keys keep their height until then. */
function grow(place: HTMLTextAreaElement) {
  const keys = place.closest<HTMLElement>(".tkeyb");
  if (keys) keys.style.height = `${keys.offsetHeight}px`;
  place.style.height = "auto";
  place.style.height = `${Math.min(place.scrollHeight, 132)}px`;
  keys?.style.removeProperty("height");
}

/** Waits until the terminal has said nothing for a moment. */
function quiet(id: number): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      clearTimeout(limit);
      stop();
      resolve();
    };
    let timer = window.setTimeout(end, 450);
    const limit = window.setTimeout(end, 1500);
    const stop = onRead((from) => {
      if (from !== id) return;
      clearTimeout(timer);
      timer = window.setTimeout(end, 70);
    });
  });
}

function KeyButton(props: {
  face: PhoneKey;
  isOn?: boolean;
  onPress: () => void;
  children?: ComponentChildren;
}) {
  const { face, isOn = false } = props;
  const timer = useRef(0);
  const act = useRef(props.onPress);
  act.current = props.onPress;
  const stop = () => {
    clearInterval(timer.current);
    clearTimeout(timer.current);
  };
  useEffect(() => stop, []);
  const children = [props.children].flat().filter(Boolean);
  return (
    <button
      type="button"
      class={`k1 ${isOn ? "kon" : ""}`}
      aria-label={face.words}
      aria-pressed={isOn}
      onMouseDown={stay}
      onContextMenu={stay}
      onPointerDown={() => {
        stop();
        if (!face.repeats) return;
        act.current();
        timer.current = window.setTimeout(() => {
          timer.current = window.setInterval(() => {
            act.current();
          }, REPEAT);
        }, HOLD);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onClick={(event) => {
        // A key that repeats has acted when it went down; a keyboard or a screen reader has not.
        if (!face.repeats || !event.detail) act.current();
      }}
    >
      {children.length ? children : face.name}
    </button>
  );
}
