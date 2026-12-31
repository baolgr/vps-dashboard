/** A phone, for the tests: jsdom has neither fingers nor a keyboard. */

const calm = matchMedia;
/** The pages ask for a movement or not, and for a finger or a mouse. */
export function pretend({ touch = true, moves = false } = {}) {
  globalThis.matchMedia = (query) =>
    Object.assign(calm(query), { matches: query.includes("coarse") ? touch : !moves && query.includes("reduced") });
}

type Point = [x: number, y: number];

/** `true` when the page has kept the browser from doing its own part. */
export function touch(
  target: EventTarget,
  type: "start" | "move" | "end" | "cancel",
  ...points: Point[]
): boolean {
  const fingers = points.map(([clientX, clientY], identifier) => ({ identifier, clientX, clientY, target }));
  const event = Object.assign(new Event(`touch${type}`, { bubbles: true, cancelable: true }), {
    touches: type === "end" || type === "cancel" ? [] : fingers,
    changedTouches: fingers,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/** Safari only makes smaller the part of the page that is seen. */
export function fakeRoom() {
  const room = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
  Object.defineProperty(window, "visualViewport", { value: room, configurable: true });
  const change = (height: number, offsetTop = 0) => {
    Object.assign(room, { height, offsetTop });
    room.dispatchEvent(new Event("resize"));
  };
  return { room, change };
}

/** What jsdom does not measure. */
export const size = (element: Element, sizes: Record<string, number>) => {
  for (const [name, value] of Object.entries(sizes)) {
    Object.defineProperty(element, name, { value, configurable: true, writable: true });
  }
};
