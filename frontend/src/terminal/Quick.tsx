/** A terminal that comes from the top of the other pages, and goes back there. */

import { useEffect } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { redraw, view } from "../app/control";
import { toggleQuick } from "../app/shortcuts";
import { isCalm } from "../app/still";
import { terminalWindow } from "../pages/Terminal";

export function Quick({ d }: { d: Dashboard }) {
  const Window = terminalWindow();
  const isLeaving = view.quick === "leaving";
  useEffect(() => {
    if (!isLeaving) return;
    const timer = setTimeout(
      () => {
        view.quick = null;
        redraw();
      },
      isCalm() ? 0 : 200,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [isLeaving]);
  if (!Window) return null;
  return (
    <div
      class={isLeaving ? "qk out" : "qk"}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) toggleQuick();
      }}
    >
      <Window d={d} isQuick />
    </div>
  );
}
