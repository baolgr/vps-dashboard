/** A result written in a small, safe part of Markdown. Everything is shown as text: a link, a
 * picture or a tag of the source never becomes one in the page. */

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";

type Block =
  | { kind: "text" | "code" | "formula"; text: string }
  | { kind: "list"; ordered: boolean; from: number; items: string[] };

export interface Section {
  /** Empty before the first title, and when it goes on with the one before. */
  title: string;
  blocks: Block[];
}

/** The page draws a section at once: a longer one goes on in another. */
const LONGEST = 200;

/** One section for each title. */
export function parseProse(source: string): Section[] {
  const sections: Section[] = [{ title: "", blocks: [] }];
  const lines = source.split("\n");
  let at = 0;
  const add = (block: Block) => {
    const last = sections.at(-1);
    if (last && last.blocks.length < LONGEST) last.blocks.push(block);
    else sections.push({ title: "", blocks: [block] });
  };
  const take = (matches: (line: string) => boolean) => {
    const taken: string[] = [];
    while (at < lines.length && matches(lines[at] ?? "")) taken.push(lines[at++] ?? "");
    return taken;
  };
  while (at < lines.length) {
    const line = lines[at] ?? "";
    const title = /^#{1,6}\s+(.*?)\s*#*$/s.exec(line)?.[1];
    if (title !== undefined) {
      sections.push({ title, blocks: [] });
      at++;
    } else if (line.startsWith("```")) {
      at++;
      add({ kind: "code", text: take((next) => !next.startsWith("```")).join("\n") });
      at++;
    } else if (/^\s*\$\$/.test(line)) {
      const closed = /\$\$\s*$/.test(line.replace(/^\s*\$\$/, ""));
      let text = lines[at++] ?? "";
      if (!closed) text += "\n" + take((next) => !next.includes("$$")).join("\n");
      if (!closed) text += "\n" + (lines[at++] ?? "");
      add({ kind: "formula", text: text.replaceAll("$$", "").trim() });
    } else if (/^\s*\|/.test(line)) {
      add({ kind: "code", text: take((next) => /^\s*\|/.test(next)).join("\n") });
    } else if (LIST.test(line)) {
      const items: string[] = [];
      for (const next of take((other) => LIST.test(other) || /^\s+\S/.test(other))) {
        if (LIST.test(next)) items.push(next.replace(LIST, ""));
        else items.push(`${items.pop() ?? ""} ${next.trim()}`);
      }
      const ordered = /^\s*\d/.test(line);
      for (let from = 0; from < items.length; from += LONGEST) {
        if (from) sections.push({ title: "", blocks: [] });
        add({ kind: "list", ordered, from, items: items.slice(from, from + LONGEST) });
      }
    } else if (line.trim()) {
      at++; // in any case, so that the loop ends
      add({ kind: "text", text: [line, ...take(isText)].join(" ") });
    } else at++;
  }
  return sections.filter(({ title, blocks }) => title || blocks.length);
}

const LIST = /^\s*([-*•]|\d+[.)])\s+/;

const isText = (line: string) =>
  line.trim() !== "" && !/^(#{1,6}\s|```|\s*\$\$|\s*\|)/.test(line) && !LIST.test(line);

/** `code`, **strong**, *light* and $formulas$ in a line. */
const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\$[^$\s](?:[^$]*[^$\s])?\$(?!\d))/;

export const Inline = ({ text }: { text: string }) => (
  <>
    {text.split(INLINE).map((part, i) => {
      if (i % 2 === 0) return part.replace(/\\([$*_`#])/g, "$1");
      if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
      if (part.startsWith("**")) return <b key={i}>{part.slice(2, -2)}</b>;
      if (part.startsWith("*")) return <i key={i}>{part.slice(1, -1)}</i>;
      return <Formula key={i} source={part.slice(1, -1)} />;
    })}
  </>
);

type Draw = (source: string, block: boolean) => ComponentChildren;
let drawFormula: Draw | null = null;

/** Its source is shown until the small module that draws formulas is there, or if it cannot come. */
function Formula({ source, block = false }: { source: string; block?: boolean }) {
  const [draw, setDraw] = useState<{ with: Draw } | null>(() =>
    drawFormula ? { with: drawFormula } : null,
  );
  useEffect(() => {
    if (draw) return;
    import("./formula").then(
      (module) => {
        drawFormula = module.drawFormula;
        setDraw({ with: module.drawFormula });
      },
      () => undefined,
    );
  }, [draw]);
  return <>{draw?.with(source, block) ?? <code class={block ? "tex" : ""}>{source}</code>}</>;
}

function BlockView({ block }: { block: Block }) {
  if (block.kind === "list") {
    const items = block.items.map((item, i) => (
      <li key={i}>
        <Inline text={item} />
      </li>
    ));
    if (!block.ordered) return <ul>{items}</ul>;
    return <ol style={block.from ? `counter-reset:item ${block.from}` : ""}>{items}</ol>;
  }
  if (block.kind === "formula") return <Formula source={block.text} block />;
  if (block.kind === "code") {
    return (
      <pre>
        {block.text.split("\n").map((line, i) => (
          <span key={i}>{line || " "}</span>
        ))}
      </pre>
    );
  }
  return (
    <p>
      <Inline text={block.text} />
    </p>
  );
}

export const SectionView = ({ section, blocks }: { section: Section; blocks?: number }) => (
  <section class="sec">
    {section.title && (
      <h3>
        <Inline text={section.title} />
      </h3>
    )}
    {section.blocks.slice(0, blocks).map((block, i) => (
      <BlockView key={i} block={block} />
    ))}
  </section>
);

/** A title without its signs, for the list of contents. */
export const plain = (text: string) => text.replace(/[*`$]/g, "");
