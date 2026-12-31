import { vi } from "vitest";

/** Sees when the page loads itself again, which jsdom does not do. */
export function watchReload() {
  const reload = vi.fn<() => void>();
  const real = location;
  const seen = new Proxy(
    {},
    {
      get: (_, name): unknown => (name === "reload" ? reload : Reflect.get(real, name, real)),
      set: (_, name, value) => Reflect.set(real, name, value, real),
    },
  );
  vi.stubGlobal("location", seen);
  return reload;
}
