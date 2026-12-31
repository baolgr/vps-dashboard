/** The changes proposed by a task: the text of `git diff`, one part for each file. */

import { num } from "../ui/format";

export interface ChangedFile {
  name: string;
  lines: string[];
  added: number;
  removed: number;
}

/** What git writes above the changes, and that the name already says. */
const HEADER = /^(index |--- |\+\+\+ |(new|deleted) file mode|old mode|new mode|similarity index)/;

export function parsePatch(patch: string): ChangedFile[] {
  const parts = patch.split(/^diff --git /m).slice(1);
  return parts.map((part) => {
    const [first = "", ...rest] = part.replace(/\n$/, "").split("\n");
    const start = rest.findIndex((line) => line.startsWith("@@"));
    const header = start < 0 ? rest : rest.slice(0, start);
    const changes = start < 0 ? [] : rest.slice(start);
    const deleted = header.some((line) => line.startsWith("deleted file"));
    const name = / b\/(.*)$/.exec(first)?.[1] ?? first;
    return {
      name: deleted ? `${name} (deleted)` : name,
      lines: [...header.filter((line) => line && !HEADER.test(line)), ...changes],
      added: changes.filter((line) => line.startsWith("+")).length,
      removed: changes.filter((line) => line.startsWith("-")).length,
    };
  });
}

const TONES: Record<string, string> = { "+": "p", "-": "m", "@": "h" };

export const PatchLine = ({ line }: { line: string }) => (
  <span class={TONES[line.charAt(0)]}>{line || " "}</span>
);

export const Changes = ({ added, removed }: { added: number; removed: number }) => (
  <>
    <span class="ad">+{num(added)}</span> <span class="de">−{num(removed)}</span>
  </>
);

/** What an open row draws. */
export const linesOf = (files: ChangedFile[]) =>
  files.flatMap(({ name, lines }) => [
    { isName: true, text: name },
    ...lines.filter((text) => !text.startsWith("@@")).map((text) => ({ isName: false, text })),
  ]);

/** The first lines of all the files, for an open row. */
export function PatchStart({ files, count }: { files: ChangedFile[]; count: number }) {
  return (
    <>
      {linesOf(files).slice(0, count).map(({ isName, text }, i) =>
        isName ? (
          <span key={i} class="h">
            {text}
          </span>
        ) : (
          <PatchLine key={i} line={text} />
        ),
      )}
    </>
  );
}
