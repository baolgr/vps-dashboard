/** The pieces shared by the pages. */

import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { openWindow, sentWords, setSeen, type Window } from "../app/control";
import { GLIDE, glide, showWhole, slide } from "../app/glide";
import { isStill } from "../app/still";
import type { Focus } from "../city/city";
import { Stage, StageRoom } from "../city/Stage";
import type { Dashboard } from "../api/dashboard";
import { pageName, type PageName } from "../model/pages";
import { cityData, placeOf, silences, TONE, waiting, type AlertItem } from "../model/status";
import { ago, listed, num, span } from "./format";
import { isOpened, lengthOf, setLength, setOpened } from "./kept";
import { Breakable, Dot, Name } from "./marks";

/** The same stage on every page but Home: one line of title, one line of text, the city. */
export function Hero(props: {
  d: Dashboard;
  focus: Focus;
  title: string;
  children: ComponentChildren;
}) {
  return (
    <div class="top">
      <Stage focus={props.focus} data={cityData(props.d)} />
      <header>
        <h1 tabIndex={-1}>{props.title}</h1>
        {props.children}
      </header>
      <StageRoom focus={props.focus} />
    </div>
  );
}

export function Group(props: {
  /** Its name in an address. */
  id?: string;
  name: string;
  count?: number | undefined;
  icon?: ComponentChildren;
  side?: ComponentChildren;
  children: ComponentChildren;
}) {
  return (
    <section class="grp" data-id={props.id}>
      <div class="gh">
        <h2>
          {props.icon}
          {props.name} {props.count !== undefined && <small>{num(props.count)}</small>}
        </h2>
        {props.side}
      </div>
      {props.children}
    </section>
  );
}

/** The first rows, then "134 more", twenty at a time. */
export function List<Item>(props: {
  id: string;
  items: Item[];
  first: number;
  children: (item: Item) => ComponentChildren;
  /** The row of the address is always there. */
  has?: (item: Item) => boolean;
  /** Rows that the page does not have yet. */
  missing?: number;
  onMore?: () => void;
}) {
  const { items, missing = 0 } = props;
  const [more, setMore] = useState(lengthOf(props.id));
  const target = props.has ? items.findIndex(props.has) + 1 : 0;
  const shown = Math.max(props.first + more, target);
  const rest = items.length + missing - Math.min(shown, items.length);
  return (
    <>
      {items.slice(0, shown).map(props.children)}
      {rest > 0 && (
        <button
          class="all"
          onClick={() => {
            if (shown + 20 > items.length && missing) props.onMore?.();
            const next = shown - props.first + 20;
            setLength(props.id, next);
            glide(() => {
              setMore(next);
            });
          }}
        >
          {shown ? `${num(rest)} more` : "Show"}
        </button>
      )}
    </>
  );
}

/** A row that closes keeps its text while it goes. */
const STEPS = { open: "on", leaving: "away", closed: "" };

/** A row that opens in place. What is inside is made only when it is open. A long one can be closed
 * from anywhere in it: its title stays under the navigation. */
export function Fold(props: {
  id: string;
  kind?: string;
  /** The row of the address. */
  target?: boolean;
  open?: boolean;
  /** Called before the row opens, to get its text sooner. */
  prepare?: (() => void) | undefined;
  summary: ComponentChildren;
  children: () => ComponentChildren;
}) {
  const isFirst = props.open || props.target || isOpened(props.id);
  const [step, setStep] = useState<keyof typeof STEPS>(isFirst ? "open" : "closed");
  const row = useRef<HTMLDetailsElement>(null);
  const timer = useRef(0);
  const turn = (isOpening: boolean) => {
    clearTimeout(timer.current);
    if (!isOpening && !isStill()) {
      timer.current = window.setTimeout(() => {
        setStep("closed");
      }, GLIDE);
    }
    glide(() => {
      setStep(isOpening ? "open" : isStill() ? "closed" : "leaving");
    }, row.current);
    if (isOpening) showWhole(row.current);
  };
  const { target } = props;
  const isOpen = useRef(isFirst);
  isOpen.current = step === "open";
  const last = useRef(turn);
  last.current = turn;
  useEffect(() => {
    if (target && !isOpen.current) last.current(true);
  }, [target]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  return (
    <details
      class={`it ${props.kind ?? ""} ${STEPS[step]}`}
      data-id={props.id}
      open={step !== "closed"}
      ref={row}
    >
      <summary
        onPointerEnter={props.prepare}
        onFocus={props.prepare}
        onClick={(event) => {
          event.preventDefault();
          if ((event.target as Element).closest("button")) return; // it has its own command
          setOpened(props.id, step !== "open");
          turn(step !== "open");
        }}
      >
        {props.summary}
      </summary>
      {step !== "closed" && (
        <div class="bod">
          <div>{props.children()}</div>
        </div>
      )}
    </details>
  );
}

/** A row that does not open. */
export const Line = (props: { name: string; sub?: string; value: string; tone?: string }) => (
  <div class="it flat">
    <div class="r">
      <span class="n">
        <b>{props.name}</b>
        {props.sub && <small class="sub">{props.sub}</small>}
      </span>
      <span class={`w ${props.tone ?? ""}`}>{props.value}</span>
    </div>
  </div>
);

export type Fact = [name: ComponentChildren, value: ComponentChildren, wide?: "wide"];

/** Two blocks of facts: what happened, then where. An unknown one is not written. */
export const Facts = ({ blocks }: { blocks: Fact[][] }) => (
  <div class="fx">
    {blocks.map((facts, i) => (
      <dl key={i}>
        {facts
          .filter(([, value]) => value || value === 0)
          .map(([name, value, wide], n) => (
            <div key={n} class={wide}>
              <dt>{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
    ))}
  </div>
);

export const Bar = ({ value, more = 0 }: { value: number; more?: number }) => (
  <span class="bar2" aria-hidden="true">
    <i style={`width:${Math.min(100, value)}%`} />
    {more > 0 && <i style={`width:${Math.min(100 - Math.min(100, value), more)}%`} />}
  </span>
);

export function Bars(props: {
  name: string;
  rows: { name: string; value: number }[];
  text?: (value: number) => string;
}) {
  const highest = Math.max(...props.rows.map(({ value }) => value), 0) || 1;
  return (
    <aside class="side free">
      <h2>{props.name}</h2>
      <ul>
        {props.rows.map(({ name, value }) => (
          <li key={name}>
            <div class="t">
              <b>{name}</b>
              <span>{(props.text ?? num)(value)}</span>
            </div>
            <Bar value={(value / highest) * 100} />
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function Choice<Id extends string>(props: {
  name: string;
  options: { id: Id; name: string }[];
  value: Id;
  onChange: (id: Id) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef<DOMRect | undefined>(undefined);
  const thumb = () => box.current?.querySelector(".thumb");
  useLayoutEffect(() => {
    slide(thumb(), last.current);
    last.current = undefined;
  }, [props.value]);
  return (
    <div class="seg" role="group" aria-label={props.name} ref={box}>
      {props.options.map(({ id, name }) => (
        <button
          key={id}
          // In a form, a button sends it unless told otherwise.
          type="button"
          aria-pressed={id === props.value}
          onClick={() => {
            last.current = thumb()?.getBoundingClientRect();
            props.onChange(id);
          }}
        >
          {id === props.value && <i class="thumb" />}
          {name}
        </button>
      ))}
    </div>
  );
}

// Alerts

/** A short end ("failed") always stays on the line; a longer sentence wraps. The middle of a name is
 * only cut when its row, one click away, has it whole. `link`: where all of its line leads, or
 * `null` when there is no more to say than it. */
export function AlertTitle({ title, link }: { title: string; link: string | null }) {
  if (link === null) {
    return (
      <b class="wr">
        <Breakable text={title} />
      </b>
    );
  }
  const [, name = "", end = ""] = /^(\S+)( .*)$/.exec(title) ?? [];
  if (name.length > 14 && end.length <= 10 && link.includes("/")) {
    return (
      <a href={`#${link}`}>
        <u>
          <Name text={name} />
        </u>
        <q>{end}</q>
      </a>
    );
  }
  return (
    <a class="wr" href={`#${link}`}>
      <Breakable text={title} />
    </a>
  );
}

/** The list moves up under the pointer: the end of a double click is not for the next alert. */
const once = (action: () => void) => (event: MouseEvent) => {
  if (event.detail <= 1) action();
};

export function AlertRow(props: { alert: AlertItem; now: number; onItsPage?: boolean }) {
  const { alert } = props;
  const words = alert.seen ? "Show again" : "Seen";
  const place = placeOf(alert);
  const isHere = props.onItsPage && !place.includes("/");
  return (
    <li>
      <Dot kind={TONE[alert.level]} />
      <AlertTitle title={alert.title} link={isHere ? null : place} />
      <span>
        {!props.onItsPage && `${pageName(alert.domain)}, `}
        {ago(alert.started, props.now)}
      </span>
      <button
        aria-label={`${alert.seen ? words : "Mark as seen"}: ${alert.title}`}
        onClick={once(() => void setSeen(alert, !alert.seen))}
      >
        {words}
      </button>
    </li>
  );
}

/** What does not answer: told on one line, which leads to its page. There is nothing to hide. */
export function LostRow({ d }: { d: Dashboard }) {
  const lost = silences(d);
  const [first] = lost;
  if (!first) return null;
  return (
    <li class="lost">
      <Dot kind="old" />
      <a href={`#${first.link}`}>No answer from {listed(lost.map(({ name }) => name))}</a>
      <span>
        {lost.length > 1
          ? "last known values"
          : first.since !== null && `for ${span(d.now - first.since)}`}
      </span>
    </li>
  );
}

/** The alerts of a page that are not about one of its rows. `told`: the part of the page that tells
 * its own alerts, even when they are many in one line. */
export function Attention({ d, page, told }: { d: Dashboard; page: PageName; told?: string }) {
  const alerts = waiting(d, page).filter(
    (alert) => !alert.link.includes("/") && placeOf(alert) !== `${page}/${told}`,
  );
  if (!alerts.length) return null;
  return (
    <Group name="Needs attention" count={alerts.length}>
      <ul class="als">
        {alerts.map((alert) => (
          <AlertRow key={alert.id} alert={alert} now={d.now} onItsPage />
        ))}
      </ul>
    </Group>
  );
}

/** A command at the end of an open row. Once it is sent, the row says so until the data follow.
 * `isMain`: it repairs what the row is about, so it comes first. */
export function Order(props: {
  id: string;
  window: () => Window;
  isMain?: boolean;
  isGrave?: boolean;
  children: string;
}) {
  const words = sentWords(props.id);
  if (words) return <span class="read sent">{words}</span>;
  return (
    <button
      class={`read ${props.isGrave ? "grave" : props.isMain ? "ok" : ""}`}
      onClick={() => {
        openWindow(props.window());
      }}
    >
      {props.children}
    </button>
  );
}

/** "+" beside a title. */
export const Plus = ({ name, window }: { name: string; window: Window }) => (
  <button
    class="plus"
    aria-label={name}
    title={name}
    onClick={() => {
      openWindow(window);
    }}
  />
);

/** The alerts about these rows that the user has not seen, as one. */
function unseen(d: Dashboard, links: string[]): AlertItem | null {
  const rows = new Set(links);
  const alerts = d.alerts.filter(({ link, seen }) => !seen && rows.has(link));
  return alerts[0] ? { ...alerts[0], ids: alerts.map(({ id }) => id) } : null;
}

/** "Seen" on a closed row: once it is open, the button is at its end. */
export function Tick({ d, link }: { d: Dashboard; link: string }) {
  const item = unseen(d, [link]);
  if (!item) return null;
  return (
    <button
      class="tick"
      aria-label={`Mark as seen: ${item.title}`}
      onClick={once(() => void setSeen(item, true))}
    >
      Seen
    </button>
  );
}

/** Beside the title of a group: all of its rows at once, the ones that are not shown included. */
export function SeenAll({ d, links }: { d: Dashboard; links: string[] }) {
  const item = unseen(d, links);
  if (!item || item.ids.length < 2) return null;
  return (
    <button class="act" onClick={once(() => void setSeen(item, true))}>
      Mark all as seen
    </button>
  );
}

/** "Mark as seen" at the end of an open row, when an alert is about it. `isSecond`: another button
 * repairs what the alert says. */
export function SeenButton(props: {
  d: Dashboard;
  link: string;
  isSecond?: boolean;
  children: string;
}) {
  const item = unseen(props.d, [props.link]);
  if (!item) return null;
  return (
    <button
      class={props.isSecond ? "read" : "read ok"}
      onClick={once(() => void setSeen(item, true))}
    >
      {props.children}
    </button>
  );
}
