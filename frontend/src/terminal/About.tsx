/** What was pressed: a command that has run, a link, or a selection. */

import { useEffect, useRef, useState } from "preact/hooks";
import type { Shown } from "../api/types";
import { openText, say } from "../app/control";
import { isTouch } from "../app/keyboard";
import { useFading } from "../app/glide";
import { useAway } from "../app/touch";
import { some } from "../ui/format";
import { outputIn, typedAfterPrompt } from "./ask";
import { textOf, wish } from "./desk";
import type { Spot } from "./Pane";

export interface Pressed {
  spot: Spot;
  command: string;
  link: string | null;
  chosen: string;
  /** Lines printed; `null`: not known before it is read. */
  count: number | null;
  read: () => Promise<string>;
  /** From the top of its box. */
  top: number;
  bottom: number;
}

/** `null`: nothing to say about this place. A program that listens to the mouse gets the press. */
export function pressedAt(spot: Spot, shown: Shown): Pressed | null {
  const { view, place } = spot;
  const { terminal } = view.screen;
  const link = view.linkAt(place);
  const chosen = view.hasChosen ? terminal.selected() : "";
  const line = view.lineAt(place);
  const near = { top: view.topOf(line), bottom: view.topOf(line + 1) };
  const bare = { spot, command: "", link, chosen, count: null, read: () => Promise.resolve(""), ...near };

  if (shown.session !== null) {
    const { session } = shown;
    const lines = view.lines();
    let y = Math.min(view.letterAt(place).y, lines.length - 1);
    while (y >= 0 && typedAfterPrompt(lines[y] ?? "") === null) y--;
    const command = typedAfterPrompt(lines[y] ?? "");
    if (command && shown.inside.free) {
      const read = async () => (outputIn(await textOf(session), command) ?? []).join("\n");
      return { ...bare, command, read, top: view.topOf(line - (view.letterAt(place).y - y)) };
    }
  } else if (!terminal.isWhole) {
    const found = terminal.commandAt(line);
    if (found) {
      const { text, first, from, to } = found;
      const read = () => Promise.resolve(terminal.printedBy(found));
      const [top, bottom] = [view.topOf(first), view.topOf(to + 1)];
      return { ...bare, command: text, count: Math.max(0, to - from + 1), read, top, bottom };
    }
  }
  if (link || chosen) return bare;
  if (isTouch() && terminal.hasMouse) {
    for (const action of ["press", "release"] as const) {
      view.screen.type(view.mouse(action, "left", place, 0));
    }
  } else if (isTouch()) view.toEnd(); // who presses it wants to write
  return null;
}

const copy = async (text: Promise<string> | string) => {
  try {
    // Given as a promise: Safari only lets a page copy during the press itself.
    const later = Promise.resolve(text).then((said) => new Blob([said], { type: "text/plain" }));
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": later })]);
    say("Copied");
  } catch {
    say("It cannot be copied.");
  }
};

export function About({ pressed, onClose }: { pressed: Pressed; onClose: () => void }) {
  const { spot, command, link, chosen, count, read } = pressed;
  const box = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState("visibility:hidden");
  const [mark, setMark] = useState("");

  useEffect(() => {
    const own = box.current;
    const around = own?.offsetParent?.getBoundingClientRect();
    if (!own || !around) return;
    const pane = spot.view.box.getBoundingClientRect();
    const [top, bottom] = [Math.max(0, pressed.top), Math.min(pane.height, pressed.bottom)];
    const from = pane.top - around.top;
    setMark(`top:${from + top}px;height:${bottom - top}px;left:${pane.left - around.left}px;width:${pane.width}px`);
    // Under what the command printed when it is short: it stays readable.
    const isShort = !!command && bottom - top < pane.height * 0.4;
    const press = from + spot.place.y - spot.view.hidden;
    const [over, under] = isShort ? [from + top - 6, from + bottom + 6] : [press - 26, press + 14];
    const fits = under + own.offsetHeight + 8 < around.height;
    const y = fits ? under : Math.max(8, over - own.offsetHeight);
    const left = pane.left - around.left + spot.place.x;
    const x = isTouch() ? 8 : Math.max(8, Math.min(left, around.width - own.offsetWidth - 8));
    setStyle(`top:${y}px;left:${x}px`);
    own.querySelector("button")?.focus({ preventScroll: true });
  }, [pressed, spot, command]);

  useAway(box, onClose);
  useFading(box);

  const act = (run: () => unknown) => () => {
    onClose();
    run();
  };
  const show = async () => {
    try {
      const text = await read();
      if (text) openText({ title: command, about: "What this command printed", text });
      else say("This command printed nothing.");
    } catch {
      say("It cannot be read any more.");
    }
  };
  return (
    <>
      {command && <i class="tmark" style={mark} />}
      <div class="pout" role="menu" style={style} ref={box}>
        {command && <b>{command}</b>}
        {command && count !== null && (
          <small>{count ? `${some(count, "line")} printed` : "It printed nothing"}</small>
        )}
        {link && <b class={command && "plink"}>{link}</b>}
        <div>
          {chosen && (
            <button role="menuitem" onClick={act(() => copy(chosen))}>
              Copy selection
            </button>
          )}
          {command && (
            <>
              <button role="menuitem" disabled={count === 0} onClick={act(show)}>
                Read
              </button>
              <button role="menuitem" disabled={count === 0} onClick={act(() => copy(read()))}>
                Copy
              </button>
              <button
                role="menuitem"
                onClick={act(() => {
                  wish({ do: "write", text: command, runs: true });
                })}
              >
                Run again
              </button>
            </>
          )}
          {link && (
            <button role="menuitem" onClick={act(() => open(link, "_blank", "noopener"))}>
              Open link
            </button>
          )}
          {link && !command && (
            <button role="menuitem" onClick={act(() => copy(link))}>
              Copy link
            </button>
          )}
        </div>
      </div>
    </>
  );
}
