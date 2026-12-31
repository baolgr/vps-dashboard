/** The city, and the window of the terminals once its code is there: nobody else pays for it. */

import { useRef } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { useFinger } from "../app/touch";
import { Stage } from "../city/Stage";
import { alone, cityData } from "../model/status";
import { Foot } from "../ui/Foot";
import { later } from "../ui/later";

export const terminalWindow = later<{ d: Dashboard; isQuick?: boolean }>(async () => {
  const { Workspace } = await import("../terminal/Workspace");
  return Workspace;
});

export function Terminal({ d }: { d: Dashboard }) {
  const Window = terminalWindow();
  const page = useRef<HTMLDivElement>(null);
  useFinger(page);
  return (
    <div class="tp" ref={page}>
      <Stage focus="terminal" data={cityData(d)} />
      <h1 class="say" tabIndex={-1}>
        Terminal
      </h1>
      {Window ? (
        <Window d={d} />
      ) : (
        <section class="twin" aria-busy="true">
          <p>{d.offline ? alone(d) : "Opening the terminals"}</p>
        </section>
      )}
      <Foot d={d} isHome={false} />
    </div>
  );
}
