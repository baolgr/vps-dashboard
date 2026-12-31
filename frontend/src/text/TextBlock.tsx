/** A long text in an open row: its beginning, and a button that says how much there is to read. */

import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      class="act"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => {
            setCopied(false);
          }, 1500);
        });
      }}
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function TextBlock(props: {
  name: string;
  /** `undefined` while it comes, `null` when it cannot be read. */
  text: string | null | undefined;
  /** The address of the sheet, and the words of its button, when the text is long. */
  long?: { href: string; words: string } | null;
  children: (text: string) => ComponentChildren;
}) {
  const { text, long } = props;
  return (
    <>
      <div class="cap">
        <span>{props.name}</span>
        {text && <CopyButton text={text} />}
      </div>
      {text === undefined && <pre class="empty" aria-busy="true" />}
      {text === null && <p class="none">It cannot be read for now.</p>}
      {text && props.children(text)}
      {text && long && (
        <a class="read go" href={long.href}>
          {long.words}
        </a>
      )}
    </>
  );
}
