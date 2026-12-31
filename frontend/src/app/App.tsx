import { useEffect, useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { PAGES, type PageName } from "../model/pages";
import { alone, flagOf } from "../model/status";
import { Agents } from "../pages/Agents";
import { Cluster } from "../pages/Cluster";
import { History } from "../pages/History";
import { Home } from "../pages/Home";
import { Mistral } from "../pages/Mistral";
import { Server } from "../pages/Server";
import { Terminal, terminalWindow } from "../pages/Terminal";
import { Quick } from "../terminal/Quick";
import { Hero } from "../ui/blocks";
import { Foot } from "../ui/Foot";
import { later } from "../ui/later";
import { Prompt, Said } from "../ui/marks";
import { Windows } from "../windows/Window";
import { hush, setSeen, view, type Toast } from "./control";
import { Modal } from "./Modal";
import { readingOf, Sheet } from "./Sheet";
import { openPalette } from "./shortcuts";

const VIEWS = {
  home: Home,
  cluster: Cluster,
  mistral: Mistral,
  agents: Agents,
  server: Server,
  history: History,
  terminal: Terminal,
  settings: Settings,
};

const settingsPage = later<{ d: Dashboard }>(async () => {
  const { SettingsPage } = await import("../pages/Settings");
  return SettingsPage;
});
function Settings({ d }: { d: Dashboard }) {
  const Page = settingsPage();
  return (
    <>
      <Hero d={d} focus="history" title="Settings">
        <p class="lead">{d.offline ? alone(d) : "The same on all your devices"}</p>
      </Hero>
      {Page ? (
        <Page d={d} />
      ) : (
        <div class="pg">
          <p class="none">{d.offline ? "They cannot be read for now." : "Reading them"}</p>
        </div>
      )}
    </>
  );
}

const palette = later<{ d: Dashboard }>(async () => {
  const { Palette } = await import("../windows/Palette");
  return Palette;
});

/** The code that a press will need: read before it, so that the answer is there at once. */
export function prepare() {
  for (const get of [palette, settingsPage, terminalWindow]) get();
}

function PaletteWindow({ d }: { d: Dashboard }) {
  const Content = view.hasPalette ? palette() : null;
  return (
    <Modal
      class="palette"
      title="palette-title"
      content={Content}
      onClose={() => {
        openPalette(false);
      }}
    >
      {(Shown) => <Shown d={d} />}
    </Modal>
  );
}

export function App({ d }: { d: Dashboard }) {
  const { route, toast } = view;
  const { page, item } = route;
  const Page = VIEWS[page];
  return (
    <div class={page === "home" ? "home" : `d ${page}`}>
      <Navigation d={d} page={page} />
      <main key={page}>
        <Page d={d} item={item === "output" ? null : item} />
        {page !== "terminal" && <Foot d={d} isHome={page === "home"} />}
      </main>
      <div class="toasts" role="status">
        {toast && <Message toast={toast} />}
      </div>
      <Sheet d={d} reading={readingOf(d, route)} />
      <Windows d={d} />
      <PaletteWindow d={d} />
      {view.quick && <Quick d={d} />}
    </div>
  );
}

/** What the navigation is over. Safari continues the colour of the page above it: the sky at the very
 * top, so that a page pulled down only shows more sky. */
type Over = "top" | "sky" | "page" | "window";

function Navigation({ d, page }: { d: Dashboard; page: PageName }) {
  const [over, setOver] = useState<Over>("top");
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const update = () => {
      const stage = document.querySelector<HTMLElement>(".sc");
      const ground = parseFloat(stage?.style.getPropertyValue("--q") ?? "");
      const isGone = scrollY > ground - (bar.current?.offsetHeight ?? 0);
      // The terminals do not scroll: beyond their page, there is the end of the city, not its sky.
      if (page === "terminal") setOver("window");
      else setOver(scrollY <= 0 ? "top" : isGone ? "page" : "sky");
    };
    update();
    addEventListener("scroll", update, { passive: true });
    return () => {
      removeEventListener("scroll", update);
    };
  }, [page]);
  return (
    <div class="bar" data-over={over}>
      <nav aria-label="Pages" ref={bar}>
        {PAGES.map(({ id, name }) => {
          const isHere = id === page;
          // Home already says everything in its columns.
          const flag = page === "home" || isHere ? null : flagOf(d, id);
          return (
            <a key={id} href={`#${id}`} aria-current={isHere ? "page" : undefined}>
              {isHere && <i class="pill" />}
              {id === "terminal" ? (
                <>
                  <span class="tmac">{name}</span>
                  <Prompt words={name} />
                </>
              ) : (
                <span>{name}</span>
              )}
              {flag && <i class={flag} />}
              {flag && <Said> {flag === "old" ? "does not answer" : "needs attention"}</Said>}
            </a>
          );
        })}
      </nav>
    </div>
  );
}

function Message({ toast: { text, undo, action } }: { toast: Toast }) {
  return (
    <div class="toast" onClick={hush}>
      <span>{text.replaceAll("GPU-h", "GPU-\u2060h")}</span>
      {undo && <button onClick={() => void setSeen(undo, false)}>Undo</button>}
      {action && (
        <button
          onClick={() => {
            action.run();
          }}
        >
          {action.name}
        </button>
      )}
    </div>
  );
}
