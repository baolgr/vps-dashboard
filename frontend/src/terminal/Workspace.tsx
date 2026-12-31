/** The window of the terminals: its tabs, what is side by side in them, and what a phone adds. */

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import type { Shown } from "../api/types";
import { reason } from "../api/control";
import { say } from "../app/control";
import { slide, useFading } from "../app/glide";
import { expectKeyboard, goWithKeyboard, isTouch } from "../app/keyboard";
import { isRunning, nameOf } from "../model/terminals";
import { About, pressedAt, type Pressed } from "./About";
import {
  colors,
  connection,
  desk,
  focused,
  frontTab,
  hasWish,
  isKnown,
  part,
  retry,
  show,
  start,
  terminalOf,
  toEnd,
  use,
  type Tab,
} from "./desk";
import { closeTerminal, Everything } from "./Everything";
import { newTerminal } from "./New";
import { css } from "./paint";
import { Pane, type Spot } from "./Pane";
import { Phone } from "./Phone";
import { reshape } from "./reshape";
import { Unlock } from "./Unlock";
import "./terminal.css";

/** Each device keeps how it shows them. */
const WIDE = "terminal-wide";

export function Workspace({ d, isQuick = false }: { d: Dashboard; isQuick?: boolean }) {
  const { settings } = d;
  const [hasList, setList] = useState(false);
  const [isWide, setWide] = useState(!isQuick && localStorage.getItem(WIDE) === "yes");
  const [isWriting, setWriting] = useState(false);
  const [pressed, setPressed] = useState<Pressed | null>(null);
  const [isStarting, setStarting] = useState(false);
  const hasArrived = useRef(false);
  const opening = useRef<() => Promise<void>>(() => Promise.resolve());
  const state = connection();
  const front = focused();
  const tab = frontTab();

  useEffect(() => use(), []);

  // The first time, there is a terminal at once, unless there is something to choose from.
  const isReady = isKnown();
  useEffect(() => {
    if (!isReady || hasArrived.current) return;
    hasArrived.current = true;
    if (desk.tabs.length || desk.sessions.length || hasWish()) return;
    void opening.current();
  }, [isReady]);

  const open = async (beside?: Shown) => {
    setStarting(true);
    const folder = beside?.inside.folder ?? settings.folder;
    const more = beside && { beside: beside.id, account: beside.account };
    await start({ tmux: "no", folder, ...more }).catch((problem: unknown) => {
      say(reason(problem));
    });
    setStarting(false);
  };
  opening.current = open;
  const split = () => {
    if (front) void open(front);
  };

  /** Opens the keyboard of a phone. */
  const writer = useRef<(() => void) | null>(null);
  const onSpot = (spot: Spot | null) => {
    const shown = spot && terminalOf(spot.view.screen.id);
    const found = spot && shown ? pressedAt(spot, shown) : null;
    setPressed(found);
    // Nothing to say about this place: who presses it wants to write.
    if (spot && !found) writer.current?.();
  };

  const box = useRef<HTMLElement>(null);
  /** Whatever changes the size of the window: its parts go to their new places. */
  const resize = (change: () => void) => {
    reshape(box.current, change);
  };
  useEffect(
    () =>
      goWithKeyboard((change) => {
        if (box.current?.classList.contains("typing")) resize(change);
        else change();
      }),
    [],
  );
  const writes = useRef(isWriting);
  writes.current = isWriting;
  const onWriting = (next: boolean) => {
    if (next === writes.current) return;
    resize(() => {
      setWriting(next);
      if (next) expectKeyboard();
    });
  };
  const grab = () => {
    if (!isTouch()) box.current?.querySelector<HTMLElement>(".tpane[aria-current=true] textarea")?.focus();
  };
  // After a dialog, the keyboard goes to the terminal in front, which may be a new one.
  useEffect(() => {
    document.addEventListener("close", grab, true);
    return () => {
      document.removeEventListener("close", grab, true);
    };
  }, []);

  const { background, foreground } = colors();
  const paint = `--tb:${css(background)};--tf:${css(foreground)}`;
  const isLocked = state === "locked";
  const size = isTouch() ? settings.phone_text : settings.mac_text;
  const kind = [
    "twin",
    isQuick && "quick",
    isWide && "wide",
    isWriting && front && !isLocked && "typing",
    isTouch() && "touch",
  ];
  const panes = desk.state === "ready" && !isLocked && desk.engine ? (tab?.ids ?? []) : [];
  const canWrite = isTouch() && !!front && panes.length > 0;
  useEffect(() => {
    if (!canWrite) setWriting(false);
  }, [canWrite]);
  const list = (
    <Everything
      d={d}
      onNew={(tmux) => {
        newTerminal(settings.folder, tmux);
      }}
      onDone={() => {
        if (isTouch()) setList(false);
        else grab();
      }}
    />
  );
  return (
    <section class={kind.filter(Boolean).join(" ")} style={paint} aria-label="Terminals" ref={box}>
      <div
        class="tt"
        onMouseDown={(event) => {
          event.preventDefault(); // the keyboard stays in the terminal
        }}
      >
        <button
          class="tbtn"
          aria-label="Everything that is open"
          title="Everything that is open"
          aria-pressed={hasList}
          disabled={isLocked}
          onClick={() => {
            setList(!hasList);
          }}
        >
          <i class="irows" />
        </button>
        <Tabs
          onPress={() => {
            if (isTouch()) setList(false);
          }}
        />
        <div class="tmore">
          <button
            class="tbtn"
            aria-label="New terminal"
            title="New terminal"
            disabled={isLocked}
            onClick={() => {
              newTerminal(settings.folder);
            }}
          >
            <i class="iplus" />
          </button>
          <button
            class="tbtn split"
            aria-label={tab && tab.ids.length > 1 ? "Back in a tab of its own" : "Split"}
            title={tab && tab.ids.length > 1 ? "Back in a tab of its own" : "Split (⌘D)"}
            disabled={!front || isLocked}
            onClick={() => {
              if (tab && tab.ids.length > 1) part(tab.focus);
              else split();
            }}
          >
            <i class={tab && tab.ids.length > 1 ? "isingle" : "ihalves"} />
          </button>
          {!isQuick && (
            <button
              class="tbtn"
              aria-label="Whole window"
              title={isWide ? "Back in the page" : "Whole window"}
              aria-pressed={isWide}
              onClick={() => {
                resize(() => {
                  setWide(!isWide);
                });
                if (isWide) localStorage.removeItem(WIDE);
                else localStorage.setItem(WIDE, "yes");
              }}
            >
              <i class={isWide ? "iback" : "iwhole"} />
            </button>
          )}
        </div>
      </div>
      <div class="tps">
        {isLocked && <Unlock hours={settings.hours} />}
        {!isLocked && hasList && !isTouch() && <div class="tside">{list}</div>}
        {panes.map((id) => (
          <Pane
            key={id}
            id={id}
            size={size}
            isFocused={id === tab?.focus}
            onSpot={onSpot}
            onSplit={split}
          />
        ))}
        {!isLocked && !panes.length && (
          <Nothing isStarting={isStarting} list={hasList && !isTouch() ? null : list} />
        )}
        {state === "lost" && (
          <button class="tlost" onClick={retry}>
            <i class="busy" />
            <span role="status">The connection is lost. It comes back by itself.</span>
          </button>
        )}
      </div>
      {!isLocked && hasList && isTouch() && (
        <Cover
          onClose={() => {
            setList(false);
          }}
        >
          {list}
        </Cover>
      )}
      {pressed && (
        <About
          pressed={pressed}
          onClose={() => {
            setPressed(null);
            grab();
          }}
        />
      )}
      {canWrite && (
        <Phone
          shown={front}
          keys={settings.keys}
          commands={settings.commands}
          isWriting={isWriting}
          onWriting={onWriting}
          writer={writer}
        />
      )}
    </section>
  );
}

/** Over the screen of a phone. A press beside what it shows closes it. */
function Cover({ onClose, children }: { onClose: () => void; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useFading(box);
  return (
    <div
      class="tcover"
      ref={box}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </div>
  );
}

/** Before the first terminal, or after the last one. */
function Nothing({ isStarting, list }: { isStarting: boolean; list: ComponentChildren }) {
  if (desk.problem) {
    return (
      <div class="tlock">
        <p>{desk.problem}</p>
        <button class="main" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (desk.state !== "ready" || !desk.hasAsked || isStarting || !desk.engine) {
    return <div class="tlock" aria-busy="true" />;
  }
  return <div class="tstart">{list}</div>;
}

function Tabs({ onPress }: { onPress: () => void }) {
  const row = useRef<HTMLDivElement>(null);
  const { front, tabs } = desk;
  useEffect(() => {
    row.current?.children[front]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [front, tabs.length]);
  const last = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const mark = row.current?.querySelector<HTMLElement>(".tpill");
    slide(mark, last.current?.getBoundingClientRect());
    last.current = mark?.parentElement ?? null;
  }, [front]);
  const known = connection() === "locked" ? [] : tabs;
  return (
    <div class="ttabs" role="tablist" ref={row} onClick={onPress}>
      {known.map((tab, i) => (
        <OneTab key={tab.ids.join()} tab={tab} isFront={i === front} />
      ))}
    </div>
  );
}

function OneTab({ tab, isFront }: { tab: Tab; isFront: boolean }) {
  const shown = tab.ids.flatMap((id) => terminalOf(id) ?? []);
  const own = terminalOf(tab.focus);
  const isBusy = shown.some(({ inside }) => isRunning(inside));
  return (
    <div class="ttab" aria-current={isFront}>
      <button
        role="tab"
        aria-selected={isFront}
        onClick={() => {
          if (isFront) toEnd(tab.focus);
          else show(tab.focus);
        }}
      >
        <span>
          {isBusy && <i class="sign run" />}
          {shown.map((item) => nameOf(item, desk.sessions)).join(" | ")}
        </span>
      </button>
      {own && (
        <button
          class="tx2"
          aria-label={`Close ${nameOf(own, desk.sessions)}`}
          onClick={() => {
            closeTerminal(own);
          }}
        >
          <i class="icross" />
        </button>
      )}
      {isFront && <i class="tpill" />}
    </div>
  );
}
