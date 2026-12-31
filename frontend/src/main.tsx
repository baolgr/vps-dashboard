import { render } from "preact";
import { firstState } from "./api/dashboard";
import { current, readMore, start, store } from "./api/store";
import { App, prepare } from "./app/App";
import { begin, findPlace, keepPlace, view } from "./app/control";
import { inTurn } from "./app/draw";
import { setIcons } from "./app/icons";
import { fieldInUse, followKeyboard } from "./app/keyboard";
import { listenToShortcuts } from "./app/shortcuts";
import { glide } from "./app/glide";
import { show } from "./app/motion";
import { colourBars, onSystemChange } from "./app/theme";
import { atRest, listenToFingers } from "./app/touch";
import { hasUnsent } from "./app/unsent";
import { alone, cityData, documentTitle } from "./model/status";
import "./ui/app.css";

const root = document.getElementById("app");
if (!root) throw new Error("index.html has no #app");

/** Seconds between two readings of the past, on the pages that show it. */
const PAST_PERIOD = 60;
/** The same, after a failure. */
const PAST_AGAIN = 8;
let pastAt = 0;
let lights = "";

/** For so many milliseconds, the user has just come back to the page. */
const BACK = 5000;
let backAt = -Infinity;
/** The page that was left open takes the new version of the site then: on the Home Screen of a phone,
 * nothing else would load it again. Not in the middle of something. */
const canRenew = () =>
  store.isOutdated &&
  performance.now() - backAt < BACK &&
  view.route.page !== "terminal" &&
  !(view.route.reading || view.window || view.hasPalette || view.quick) &&
  !fieldInUse() &&
  !hasUnsent();

/** Draws the whole page at once: only what changed is touched. */
const draw = () => {
  inTurn(drawPage);
};
function drawPage() {
  if (!root) return;
  const d = current();
  if (!d) {
    render(<p class="alone">{alone(store)}</p>, root);
    return;
  }
  if (!document.hidden) document.title = documentTitle(d);
  lights = lightsOf(d);
  render(<App d={d} />, root);
}

const lightsOf = (d: NonNullable<ReturnType<typeof current>>) =>
  JSON.stringify([cityData(d), d.alerts.map(({ id, seen }) => [id, seen])]);

/** New data. The city moves only when one of its lights changes. */
function update() {
  if (canRenew()) {
    keepPlace();
    location.reload();
    return;
  }
  const d = current();
  const { page } = view.route;
  if (d && lights && lightsOf(d) !== lights) show(draw, page, page);
  else glide(draw);
  findPlace();
  if (page !== "server" && page !== "history") return;
  const isLost = store.lost.history || store.lost.usage;
  if (Date.now() / 1000 - pastAt < (isLost ? PAST_AGAIN : PAST_PERIOD)) return;
  pastAt = Date.now() / 1000;
  void readMore();
}

const widthOf = () => document.documentElement.clientWidth;

function run() {
  start(firstState(), () => {
    atRest(update);
  });
  begin(draw);
  listenToShortcuts();
  listenToFingers();
  followKeyboard();
  setIcons();
  colourBars();
  onSystemChange(() => {
    setIcons();
    draw();
  });
  let width = widthOf();
  addEventListener("resize", () => {
    if (widthOf() === width) return; // only the bars of the browser moved
    width = widthOf();
    draw(); // the room of the city depends on it
  });
  // Nothing is read while the page is hidden: a count would soon be wrong.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      document.title = "VPS";
      keepPlace();
    } else backAt = performance.now();
  });
  addEventListener("pagehide", keepPlace);
  // Ready before they are asked for.
  setTimeout(() => void readMore(), 1000);
  setTimeout(prepare, 1500);
}

// Safari comes here before the style when it is late, and nothing can be measured without it:
// https://bugs.webkit.org/show_bug.cgi?id=209261
const style = document.querySelector<HTMLLinkElement>("link[rel=stylesheet]");
if (style && !style.sheet) style.onload = style.onerror = run;
else run();
