/** What moves when the page changes, on a page where everything is one under the other. */

import { render, type ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pretend, size } from "../test/finger";

interface Played {
  element: Element;
  frames: Record<string, (string | number)[]>;
  /** It stays at its end: the browser never forgets it, nor its element. */
  isKept: boolean;
  isOver: boolean;
  onfinish?: () => void;
}
let played: Played[];
let scrolled: number;

/** `data-h`: the height of what has no children. A text that leaves takes no place any more. */
const heightOf = (element: Element): number =>
  element instanceof HTMLElement && element.dataset["h"]
    ? Number(element.dataset["h"])
    : [...element.children]
        .filter((child) => !child.matches(".away > .bod"))
        .reduce((sum, child) => sum + heightOf(child), 0);
function topOf(element: Element): number {
  if (element.tagName === "MAIN" || !element.parentElement) return -scrolled;
  let top = topOf(element.parentElement) + Number((element as HTMLElement).dataset["y"] ?? 0);
  for (let last = element.previousElementSibling; last; last = last.previousElementSibling) {
    top += heightOf(last);
  }
  return top;
}

beforeEach(() => {
  vi.resetModules();
  pretend({ moves: true });
  played = [];
  scrolled = 0;
  document.body.innerHTML = `<div id="app"><div class="page"></div></div>`;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return new DOMRect(0, topOf(this), 300, heightOf(this));
  });
  vi.spyOn(Element.prototype, "animate").mockImplementation(function (this: Element, frames, how) {
    const isKept = typeof how === "object" && how.fill === "forwards";
    const one: Played = { element: this, frames: frames as Played["frames"], isKept, isOver: false };
    played.push(one);
    return Object.assign(one, {
      cancel: () => {
        one.isOver = true;
      },
    }) as unknown as Animation;
  });
  vi.stubGlobal("DOMRect", class {
    constructor(
      public left: number,
      public top: number,
      public width: number,
      public height: number,
    ) {}
    get bottom() {
      return this.top + this.height;
    }
  });
  vi.stubGlobal("scrollBy", (how: number | ScrollToOptions, y = 0) => {
    scrolled += typeof how === "number" ? y : (how.top ?? 0);
    size(window as unknown as Element, { scrollY: scrolled });
  });
  size(window as unknown as Element, { scrollY: 0 });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const root = () => document.querySelector(".page") as HTMLElement;
const draw = (page: ComponentChildren) => {
  void act(() => {
    render(<main>{page}</main>, root());
  });
};
const press = (selector: string) => {
  (document.querySelector(selector) as HTMLElement).click();
};
/** Where the animation of an element starts, in points under its place. */
const from = (selector: string) =>
  played
    .filter(({ element, frames, isOver }) => !isOver && frames["transform"] && element.matches(selector))
    .map(({ frames }) => parseFloat(String(frames["transform"]?.[0]).replace("translateY(", "")));

async function twoRows() {
  const { Fold } = await import("../ui/blocks");
  const row = (id: string) => (
    <Fold key={id} id={id} kind={id} summary={<b data-h="50">{id}</b>}>
      {() => <p data-h="300">text of {id}</p>}
    </Fold>
  );
  draw([row("one"), row("two")]);
}

it("goes down with what a row shows, then back", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await twoRows();
  press(".one > summary");
  expect(from(".two")).toEqual([-300]);
  expect(from(".one .bod")).toEqual([-300]); // the box of the text follows it
  expect(from(".one .bod > div")).toEqual([300]); // and the text stays in place
  played.length = 0;
  press(".one > summary");
  expect(document.querySelector(".one")?.className).toContain("away");
  expect(from(".two")).toEqual([300]);
  // Its box goes up with the rows, over them, and its text does not move in it.
  const ways = [".one .bod", ".one .bod > div"].map(
    (part) => played.find(({ element, frames }) => frames["transform"] && element.matches(part))?.frames,
  );
  expect(ways).toEqual([
    { transform: ["translateY(0px)", "translateY(-300px)"] },
    { transform: ["translateY(0px)", "translateY(300px)"] },
  ]);
  // And stays so until it is taken off the page, without the animation.
  expect(document.querySelector<HTMLElement>(".one .bod")?.style.transform).toBe("translateY(-300px)");
  expect(played.filter(({ isKept }) => isKept)).toEqual([]);
  vi.advanceTimersByTime(400);
  await act(() => undefined);
  expect(document.querySelector(".one .bod")).toBeNull();
});

it("lets the text of an open row go with it, from where it was read", async () => {
  const { glide } = await import("./glide");
  await twoRows();
  press(".one > summary");
  const text = document.querySelector<HTMLElement>(".one .bod > div") as HTMLElement;
  const move = (before: () => void) => {
    text.dataset["y"] = "-80"; // under its title, which has stayed at the top
    played.length = 0;
    glide(() => {
      before();
      delete text.dataset["y"];
    });
    return played.find(({ element, frames }) => element === text && frames["transform"])?.frames["transform"];
  };
  expect(
    move(() => {
      (text.firstElementChild as HTMLElement).dataset["h"] = "400";
    }),
  ).toEqual(["translateY(20px)", "translateY(0px)"]);
});

it("leaves whole a row that is closed, then opened again at once", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await twoRows();
  for (let n = 0; n < 5; n++) press(".one > summary");
  vi.advanceTimersByTime(1000);
  await act(() => undefined);
  expect(document.querySelector(".one .bod")).not.toBeNull();
  // Nothing that would keep it hidden.
  const text = played.filter(({ element }) => element.matches(".one .bod > div"));
  const hidden = text.filter(({ frames, isOver }) => !isOver && frames["opacity"]?.[1] === 0);
  expect(hidden).toEqual([]);
  for (const part of [".one .bod", ".one .bod > div"]) {
    const { opacity, transform } = (document.querySelector(part) as HTMLElement).style;
    expect([opacity, transform]).toEqual(["", ""]);
  }
});

it("does not move what is read when something comes above it", async () => {
  const { glide } = await import("./glide");
  let add = () => undefined as unknown;
  function Page() {
    const [has, setHas] = useState(false);
    add = () => {
      setHas(true);
    };
    return (
      <>
        {has && <p class="new" data-h="120" />}
        <p class="first" data-h="400" />
        <p class="read" data-h="400" />
      </>
    );
  }
  draw(<Page />);
  scrollBy(0, 450);
  glide(() => add());
  expect(document.querySelector(".new")).not.toBeNull();
  expect(scrolled).toBe(570);
  expect(from(".read")).toEqual([]);
});

it("lets what leaves fade over the page, then forgets it", async () => {
  const { glide } = await import("./glide");
  let remove = () => undefined as unknown;
  function Page() {
    const [has, setHas] = useState(true);
    remove = () => {
      setHas(false);
    };
    return (
      <>
        {has && <p class="old" data-h="100" />}
        <p class="next" data-h="100" />
      </>
    );
  }
  draw(<Page />);
  glide(() => remove());
  expect(document.querySelector("main .old")).toBeNull();
  expect(document.querySelector(".last .old")).not.toBeNull();
  expect(from(".next")).toEqual([100]);
  const fades = played.find(({ element }) => element.matches(".last"));
  expect(fades?.isKept).toBe(false);
  expect(document.querySelector<HTMLElement>(".last")?.style.opacity).toBe("0");
  fades?.onfinish?.();
  expect(document.querySelector(".last")).toBeNull();
});

it("keeps of a long page that leaves only what is seen of it, in its place", async () => {
  const { ghosts, partOf } = await import("./glide");
  draw(
    <div class="old">
      <p class="above" data-h="200">
        <b>out</b>
      </p>
      <div class="read">
        <p class="seen" data-h="1100">
          <b>text</b>
        </p>
        <p class="under" data-h="500">
          <b>out</b>
        </p>
      </div>
    </div>,
  );
  scrollBy(0, 300);
  const page = document.querySelector<HTMLElement>(".old") as HTMLElement;
  const part = partOf(page);
  draw(<p data-h="100" />);
  const last = ghosts([part]);
  expect(last?.textContent).toBe("text");
  const heights = [".above", ".seen", ".under"].map((name) => last?.querySelector<HTMLElement>(name)?.style.height);
  expect(heights).toEqual(["200px", "", "500px"]);
});

it("draws once a part that changes while the page is drawn", async () => {
  const { glide } = await import("./glide");
  // As the keys of the terminal: they look at the screen once they are there.
  function Keys() {
    const [seen, setSeen] = useState("");
    useEffect(() => {
      setSeen("a shell");
    }, []);
    return (
      <section class="keys" data-h="50">
        <p>{seen}</p>
      </section>
    );
  }
  const page = () => {
    render(
      <main>
        <Keys />
      </main>,
      root(),
    );
  };
  page();
  // New data, before the next picture of the browser: what waited for it is done in the middle.
  glide(page);
  expect(document.querySelectorAll(".keys")).toHaveLength(1);
  expect(document.querySelector(".keys")?.textContent).toBe("a shell"); // and nothing is left for later
});

it("moves nothing when the user has asked for calm, or after the edge of the screen", async () => {
  const { atOnce } = await import("./still");
  const { glide } = await import("./glide");
  await twoRows();
  atOnce(() => {
    press(".one > summary");
    glide(() => undefined);
  });
  expect(played).toEqual([]);
  expect(document.querySelector(".one .bod")).not.toBeNull();
  press(".one > summary");
  expect(played).not.toEqual([]); // only that time
  played.length = 0;
  pretend({ moves: false });
  press(".two > summary");
  expect(played).toEqual([]);
  expect(document.querySelector(".two .bod")).not.toBeNull();
});

it("adds no movement to the one of Safari when the edge of the screen goes back", async () => {
  const control = await import("./control");
  history.replaceState(null, "", "#history/jobs");
  control.begin(() => {
    draw(
      <div class="pg">
        <div class="tabs" data-h="50" />
        <div class="under" key={control.view.route.item} data-h="200" />
      </div>,
    );
  });
  const back = (hash: string, hasUAVisualTransition: boolean) => {
    played.length = 0;
    history.replaceState(null, "", hash);
    dispatchEvent(Object.assign(new PopStateEvent("popstate"), { hasUAVisualTransition }));
    return [control.view.route.item, played.length > 0];
  };
  expect(back("#history/actions", true)).toEqual(["actions", false]);
  expect(back("#history/jobs", false)).toEqual(["jobs", true]);
});

it("lets what is closed over the page fade, and leaves nothing behind", async () => {
  const { useFading } = await import("./glide");
  function Small() {
    const box = useRef<HTMLDivElement>(null);
    useFading(box);
    return <button ref={box as never}>small</button>;
  }
  draw(<Small />);
  draw(null);
  await Promise.resolve();
  const left = root().querySelector("button");
  expect([left?.inert, left?.className]).toEqual([true, "leaving"]); // seen, and no longer pressed
  expect(played.at(-1)).toMatchObject({ element: left, frames: { opacity: [1, 0] } });
  played.at(-1)?.onfinish?.();
  expect(root().querySelector("button")).toBeNull();

  pretend({ moves: false });
  draw(<Small />);
  draw(null);
  await Promise.resolve();
  expect(root().querySelector("button")).toBeNull();
});
