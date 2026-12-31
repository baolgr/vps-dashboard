/** One terminal on the page, with the keyboard and the mouse of a computer. A phone has its own keys:
 * see `Phone.tsx`. */

import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Refused } from "../api/control";
import { say } from "../app/control";
import { isTouch } from "../app/keyboard";
import { isNight } from "../app/theme";
import { focused, screenOf, sendPicture, show, takeCopy, terminalOf, write } from "./desk";
import { MODE, MODS, type Button, type Place } from "./engine";
import { pressOf, wordKey } from "./keys";
import { asJpeg } from "./picture";
import { joined, View } from "./view";

/** Where the user has pressed, for the small window about a command. */
export interface Spot {
  view: View;
  place: Place;
}

export interface Props {
  id: number;
  isFocused: boolean;
  /** Of the letters. */
  size: number;
  onSpot: (spot: Spot | null) => void;
  onSplit: () => void;
}

const BUTTONS: Button[] = ["left", "middle", "right"];
const modsOf = ({ shiftKey, ctrlKey, altKey }: MouseEvent) =>
  (shiftKey ? MODS.shift : 0) | (ctrlKey ? MODS.ctrl : 0) | (altKey ? MODS.alt : 0);

export function Pane({ id, isFocused, size, onSpot, onSplit }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const tall = useRef<HTMLDivElement>(null);
  const still = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const keys = useRef<HTMLTextAreaElement>(null);
  const view = useRef<View | null>(null);
  /** The page draws again when it changes; the view asks at each picture. */
  const front = useRef(isFocused);
  front.current = isFocused;
  const hasEngine = !!screenOf(id);
  const last = useRef({ size, onSpot });
  last.current = { size, onSpot };

  useLayoutEffect(() => {
    const screen = screenOf(id);
    if (!screen || !box.current || !tall.current || !still.current) return;
    if (!canvas.current || !text.current) return;
    const parts = {
      box: box.current,
      tall: tall.current,
      still: still.current,
      canvas: canvas.current,
      text: text.current,
    };
    const hasKeys = () => isTouch() || document.activeElement === keys.current;
    const shown = new View(screen, parts, last.current.size, () => front.current && hasKeys());
    view.current = shown;
    let timer = 0;
    // A window that is resized says so many times; each one makes the programs draw everything.
    const watcher = new ResizeObserver(() => {
      shown.draw();
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        shown.resized();
      }, 90);
    });
    watcher.observe(parts.box);
    return () => {
      clearTimeout(timer);
      watcher.disconnect();
      shown.free();
      view.current = null;
      last.current.onSpot(null);
    };
  }, [id, hasEngine]);

  const night = isNight();
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) first.current = false;
    else view.current?.change(size);
  }, [night, size]);

  useEffect(() => {
    if (isFocused && !isTouch()) keys.current?.focus({ preventScroll: true });
    view.current?.draw();
  }, [isFocused, hasEngine]);

  const type = (bytes: Uint8Array | string) => {
    const shown = view.current;
    if (!shown || !bytes.length) return;
    if (!shown.screen.type(bytes)) say("Not connected: nothing was typed.");
    if (shown.hasChosen) shown.choose(null);
    shown.toEnd();
  };

  const onKey = (event: KeyboardEvent) => {
    const shown = view.current;
    if (!shown || event.defaultPrevented) return;
    const { terminal } = shown.screen;
    if (event.metaKey && event.type === "keydown") {
      const key = event.key.toLowerCase();
      if (key === "c" && shown.hasChosen) void navigator.clipboard.writeText(terminal.selected());
      else if (key === "a") shown.choose("all");
      else if (key === "d") {
        if (!event.repeat) onSplit();
      } else if (!pressOf(event)) return; // a shortcut of the browser
      if ("cad".includes(key)) {
        event.preventDefault();
        return;
      }
    }
    const word = wordKey(event);
    const press = pressOf(event);
    if (!word && !press) return;
    event.preventDefault();
    const bytes = word ?? (press ? terminal.key(press) : "");
    if (press?.action === "release") {
      if (bytes.length) shown.screen.type(bytes);
    } else type(bytes);
  };

  /** What the keyboard has composed: an accent, a letter of another alphabet, a dictated text. */
  const onText = (event: InputEvent | CompositionEvent) => {
    const field = event.currentTarget as HTMLTextAreaElement;
    if ("isComposing" in event && event.isComposing) return;
    const { value } = field;
    field.value = "";
    type(value.replaceAll("\n", "\r"));
  };

  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    const picture = [...(event.clipboardData?.files ?? [])].find(({ type }) =>
      type.startsWith("image/"),
    );
    const shown = view.current;
    if (!shown) return;
    if (picture) {
      const account = terminalOf(id)?.account ?? "";
      asJpeg(picture)
        .then((small) => sendPicture(account, small))
        // In the terminal where it was pasted, even if another one is shown now.
        .then((path) => write(id, `${path} `, false, "anyone"))
        .catch((problem: unknown) => {
          say(problem instanceof Refused ? problem.message : "The picture was not sent.");
        });
      return;
    }
    type(shown.screen.terminal.paste(event.clipboardData?.getData("text/plain") ?? ""));
  };

  // The mouse: for the program when it wants it, to select otherwise, or with Shift

  const drag = useRef<{ button: Button; isProgram: boolean; moved: boolean } | null>(null);
  const aim = useRef<{ clientX: number; clientY: number }>({ clientX: 0, clientY: 0 });
  const scrolling = useRef(0);

  const onDown = (event: PointerEvent) => {
    const shown = view.current;
    if (!shown || event.pointerType !== "mouse") return;
    onSpot(null);
    event.preventDefault();
    if (!isFocused) show(id);
    keys.current?.focus({ preventScroll: true });
    const place = shown.at(event);
    const link = event.metaKey ? shown.linkAt(place) : null;
    if (link) {
      open(link, "_blank", "noopener");
      return;
    }
    const button = BUTTONS[event.button];
    const isProgram = shown.screen.terminal.hasMouse && !event.shiftKey;
    if (!button || (event.button === 2 && !isProgram)) return;
    box.current?.setPointerCapture(event.pointerId);
    drag.current = { button, isProgram, moved: false };
    if (isProgram) shown.screen.type(shown.mouse("press", button, place, modsOf(event)));
    else if (button === "left") shown.choose("press", place);
  };

  const onMove = (event: PointerEvent) => {
    const shown = view.current;
    if (!shown || event.pointerType !== "mouse") return;
    const place = shown.at(event);
    shown.pointer = place;
    const { current } = drag;
    const isProgram = current ? current.isProgram : shown.screen.terminal.hasMouse;
    if (isProgram) {
      const bytes = shown.mouse("motion", current?.button ?? null, place, modsOf(event));
      if (bytes.length) shown.screen.type(bytes);
    } else if (current?.button === "left") {
      aim.current = event;
      shown.choose("drag", place);
      if (!scrolling.current) scrolling.current = requestAnimationFrame(follow);
    }
    if (current) current.moved = true;
    const isLink = event.metaKey && !current && shown.linkAt(place);
    if (box.current) box.current.style.cursor = isLink ? "pointer" : "";
  };

  /** The mouse is held above or below the window: the lines come. */
  const follow = () => {
    scrolling.current = 0;
    const shown = view.current;
    if (!shown || !box.current || !drag.current) return;
    const { top, bottom } = box.current.getBoundingClientRect();
    const { clientY } = aim.current;
    const by = clientY < top ? clientY - top : clientY > bottom ? clientY - bottom : 0;
    if (!by) return;
    box.current.scrollTop += by / 4;
    shown.choose("drag", shown.at(aim.current));
    scrolling.current = requestAnimationFrame(follow);
  };

  const onUp = (event: PointerEvent) => {
    const shown = view.current;
    const { current } = drag;
    drag.current = null;
    if (!shown || !current) return;
    const place = shown.at(event);
    if (current.isProgram) {
      if (current.moved) awaitCopy(id);
      shown.screen.type(shown.mouse("release", current.button, place, modsOf(event)));
    } else if (current.button === "left") shown.choose("release", place);
  };

  // The finger: it scrolls, selects as in any text, and presses

  const hadChosen = useRef(false);
  const onTouch = ({ touches: [touch] }: TouchEvent) => {
    const shown = view.current;
    if (!touch || !shown) return;
    shown.pointer = shown.at(touch);
    shown.hold(true);
    shown.writeNow();
    hadChosen.current = getSelection()?.isCollapsed === false;
  };
  const onLeft = ({ touches }: TouchEvent) => {
    // Another finger may be on the keys.
    const isHeld = [...touches].some(({ target }) => box.current?.contains(target as Node));
    if (!isHeld) view.current?.hold(false);
  };
  const onTap = (event: MouseEvent) => {
    const shown = view.current;
    // A press that ends a selection does only that.
    if (!shown || !isTouch() || hadChosen.current || !getSelection()?.isCollapsed) return;
    if (isFocused) onSpot({ view: shown, place: shown.at(event) });
    else show(id);
  };

  return (
    <div class="tpane" aria-current={isFocused}>
      <div
        class="tbox"
        ref={box}
        onScroll={() => view.current?.scrolled()}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onTouchStart={onTouch}
        onTouchEnd={onLeft}
        onTouchCancel={onLeft}
        onClick={onTap}
        onContextMenu={(event) => {
          const shown = view.current;
          if (!shown || isTouch()) return;
          event.preventDefault();
          if (shown.screen.terminal.hasMouse && !event.shiftKey) return;
          onSpot({ view: shown, place: shown.at(event) });
        }}
      >
        <div class="tall" ref={tall}>
          <div class="still" ref={still}>
            <canvas ref={canvas} aria-hidden="true" />
            <div
              class="ttext"
              ref={text}
              role="document"
              aria-label="Screen of the terminal"
              onCopy={(event) => {
                const chosen = getSelection();
                if (!chosen || !text.current) return;
                event.preventDefault();
                event.clipboardData?.setData("text/plain", joined(chosen, text.current));
              }}
            />
          </div>
        </div>
      </div>
      <button
        class="tend"
        aria-label="To the last line"
        title="To the last line"
        tabIndex={-1}
        onMouseDown={(event) => {
          event.preventDefault(); // the keyboard stays in the terminal
        }}
        onClick={() => view.current?.toEnd()}
      >
        <i class="idown" />
      </button>
      {!isTouch() && (
        <textarea
          class="tkeys"
          ref={keys}
          aria-label={`Keyboard of the terminal`}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellcheck={false}
          onKeyDown={onKey}
          onKeyUp={onKey}
          onInput={onText}
          onCompositionEnd={onText}
          onPaste={onPaste}
          onFocus={() => {
            if (focused()?.id !== id) show(id);
            focusSaid(view.current, true);
          }}
          onBlur={() => {
            focusSaid(view.current, false);
          }}
        />
      )}
    </div>
  );
}

/** Some programs do less while nobody looks. */
function focusSaid(view: View | null, isIn: boolean) {
  view?.draw();
  if (view?.screen.terminal.has(MODE.FOCUS)) view.screen.type(isIn ? "\x1b[I" : "\x1b[O", !isIn);
}

/** tmux copies what the mouse has selected, a moment after the button is released. The browser only
 * lets a page copy during a press: the copy starts now, and its text comes later. */
function awaitCopy(id: number) {
  let timer = 0;
  const later = new Promise<Blob>((resolve, reject) => {
    const take = (text: string) => {
      clearTimeout(timer);
      resolve(new Blob([text], { type: "text/plain" }));
    };
    takeCopy({ id, take });
    timer = window.setTimeout(() => {
      takeCopy(null);
      reject(new Error("nothing was copied"));
    }, 900);
  });
  navigator.clipboard.write([new ClipboardItem({ "text/plain": later })]).catch(() => undefined);
}
