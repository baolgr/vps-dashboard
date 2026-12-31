/** What jsdom does not have. The page is calm: no movement to wait for. */

const pen: unknown = new Proxy(() => undefined, {
  get: (_, name) => (name === Symbol.toPrimitive ? () => 0 : pen),
  apply: () => pen,
  set: () => true,
});

Object.assign(HTMLCanvasElement.prototype, { getContext: () => pen });
Object.assign(HTMLDialogElement.prototype, {
  showModal(this: HTMLDialogElement) {
    this.open = true;
  },
  close(this: HTMLDialogElement) {
    this.open = false;
  },
});
Object.assign(Element.prototype, {
  scrollIntoView: () => undefined,
  scrollTo: () => undefined,
  animate: () => ({}),
});
Object.defineProperty(document, "fonts", {
  value: { load: () => Promise.resolve([]) },
  configurable: true,
});
Object.assign(globalThis, {
  scrollTo: () => undefined,
  CSS: { escape: (text: string) => text.replace(/["\\]/g, "\\$&") },
  matchMedia: (query: string) => ({
    matches: query.includes("reduced-motion"),
    addEventListener: () => undefined,
  }),
  ResizeObserver: class {
    observe = () => undefined;
    disconnect = () => undefined;
  },
});
