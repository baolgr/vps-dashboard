/** Long texts (logs, results), asked one by one when a row opens. */

import { useEffect, useState } from "preact/hooks";
import { ask } from "./dashboard";

/** Texts kept in memory: enough to come back to the last ones. */
const KEPT = 4;
/** Seconds before a text that could not be read is asked again. */
const AGAIN = 10;

interface Text {
  key: string;
  promise: Promise<string>;
  value?: string;
}

const texts = new Map<string, Text>();

/** `version` changes when the text can have changed. */
export function load(path: string, version = ""): Text {
  const key = `${path} ${version}`;
  const known = texts.get(path);
  if (known?.key === key) {
    texts.delete(path); // the last used at the end
    texts.set(path, known);
    return known;
  }
  const text: Text = {
    key,
    // The last version is shown until the new one is there.
    ...(known?.value !== undefined && { value: known.value }),
    promise: ask(`/api/documents/${path}`, 30).then(async (response) => {
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      return (text.value = await response.text());
    }),
  };
  text.promise.catch(() => {
    if (texts.get(path) === text) texts.delete(path);
  });
  texts.delete(path);
  texts.set(path, text);
  for (const old of texts.keys()) {
    if (texts.size <= KEPT) break;
    texts.delete(old);
  }
  return text;
}

const now = (change: () => void) => {
  change();
};

/** The text, `undefined` while it comes, `null` when it cannot be read. `draw`: how the page takes
 * the text that comes later. */
export function useText(path: string, version = "", draw = now): string | null | undefined {
  const [text, setText] = useState<string | null | undefined>(() => load(path, version).value);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let left = false;
    let timer = 0;
    load(path, version).promise.then(
      (value) => {
        draw(() => {
          if (!left) setText(value);
        });
      },
      () => {
        // A new version that does not come is not a reason to hide the last one.
        if (left) return;
        setText((last) => last ?? null);
        timer = window.setTimeout(() => {
          setTries(tries + 1);
        }, AGAIN * 1000);
      },
    );
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [path, version, tries, draw]);
  return text;
}
