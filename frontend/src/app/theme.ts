/** Day or night: the choice of the user on this device, or the one of the system. */

export type Theme = "auto" | "light" | "dark";

const system = matchMedia("(prefers-color-scheme: dark)");
const root = document.documentElement;
const SKY = { light: "#7cc3f3", dark: "#040a12" };

/** The site writes the choice in the page, so that it never opens in the wrong colours. */
export const theme = (): Theme => (root.dataset["theme"] as Theme | undefined) ?? "auto";

export const isNight = () => (theme() === "auto" ? system.matches : theme() === "dark");

export function setTheme(next: Theme) {
  if (next === "auto") delete root.dataset["theme"];
  else root.dataset["theme"] = next;
  colourBars();
}

/** The bars of the browser continue the sky. */
export function colourBars() {
  for (const bar of document.querySelectorAll<HTMLMetaElement>("meta[name=theme-color]")) {
    const own = bar.media.includes("dark") ? "dark" : "light";
    bar.content = SKY[theme() === "auto" ? own : isNight() ? "dark" : "light"];
  }
}

export const onSystemChange = (action: () => void) => {
  system.addEventListener("change", action);
};
