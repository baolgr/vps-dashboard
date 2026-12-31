/** What this browser keeps by itself from one visit to the next. Safari forgets it after 7 days without
 * a visit, and a private window refuses it: nothing depends on it. */

export function recall(name: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(name) ?? "null");
  } catch {
    return null; // or written by something else
  }
}

/** `null`: forgets it. */
export function remember(name: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(name);
    else localStorage.setItem(name, JSON.stringify(value));
  } catch {
    // It is only lost with the page.
  }
}
