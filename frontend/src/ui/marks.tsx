/** The small signs beside the words. Each repeats a light of the city. */

import type { ComponentChildren } from "preact";
import { isNight } from "../app/theme";
import { drawCab } from "../city/scenery";

export const Dot = ({ kind }: { kind: "bad" | "wait" | "old" }) => <i class={`dot ${kind}`} />;

export const Swatch = ({ kind }: { kind: string }) => <i class={`sw ${kind}`} />;

const cabs = new Map<boolean, HTMLCanvasElement>();

function cab(night: boolean): HTMLCanvasElement {
  const known = cabs.get(night) ?? drawCab(night).canvas;
  cabs.set(night, known);
  return known;
}

/** The taxi of a running job. */
export const Cab = () => (
  <canvas
    class="tx"
    width={20}
    height={9}
    aria-hidden="true"
    key={String(isNight())}
    ref={(canvas) => {
      canvas?.getContext("2d")?.drawImage(cab(isNight()), 0, 0);
    }}
  />
);

/** The terminal, as a shell waits for a command. On a phone, the navigation has no room for a seventh
 * name. */
export const Prompt = ({ words }: { words?: string }) => (
  <svg
    class="prompt"
    viewBox="0 0 11 9"
    width="22"
    height="18"
    shape-rendering="crispEdges"
    {...(words ? { role: "img", "aria-label": words } : { "aria-hidden": true })}
  >
    <path
      fill="currentColor"
      d="M1 1h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1v-1h1v-1h1v-1h1v-1h-1v-1h-1v-1h-1zM6 7h4v1h-4z"
    />
  </svg>
);

/** For a screen reader only. */
export const Said = ({ children }: { children: ComponentChildren }) => (
  <span class="say">{children}</span>
);

/** A long identifier may go to the next line after a dash. */
export const Breakable = ({ text }: { text: string }) => (
  <>
    {text.split(/(?<=[_-])/).map((part, i) => (
      <>
        {i > 0 && <wbr />}
        {part}
      </>
    ))}
  </>
);

/** A long identifier is cut in the middle: its end (a seed, a branch) tells two of them apart. */
export function Name({ text }: { text: string }) {
  if (text.length <= 14 || /\s/.test(text)) return <>{text}</>;
  const end = /^[_-]/.test(text.slice(-7)) ? -6 : -7;
  return (
    <span class="mid">
      <span>
        <Breakable text={text.slice(0, end)} />
      </span>
      <span>
        <Breakable text={text.slice(end)} />
      </span>
    </span>
  );
}
