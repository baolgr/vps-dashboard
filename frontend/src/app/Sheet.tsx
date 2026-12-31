/** A long text above the page. It has its own address, and Back closes it. */

import { Fragment, type ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Dashboard } from "../api/dashboard";
import { useText } from "../api/documents";
import { store } from "../api/store";
import type { Result } from "../api/types";
import { logVersion } from "../model/cluster";
import { tasksOf } from "../model/mistral";
import type { Route } from "../model/pages";
import { LogLine, linesGone } from "../text/log";
import { Changes, parsePatch, PatchLine } from "../text/patch";
import { parseProse, plain, SectionView } from "../text/prose";
import { CopyButton } from "../text/TextBlock";
import { SeenButton } from "../ui/blocks";
import { num, some } from "../ui/format";
import { Breakable, Said } from "../ui/marks";
import { closeSheet, view } from "./control";
import { isTouch } from "./keyboard";
import { Modal } from "./Modal";
import { isStill } from "./still";

/** Files or sections drawn at a time. */
const STEP = 8;

interface Reading {
  path: string;
  /** Changes when the text can have changed. */
  version: string;
  title: string;
  about: string;
  /** When the page already has it. */
  text?: string;
  /** `null`: the page does not know this task, or not yet. */
  kind: Kind | null;
}

type Kind = "log" | "told" | Result["kind"];

/** What the address asks to read. */
export function readingOf(d: Dashboard, { page, item, reading }: Route): Reading | null {
  if (!reading || !item) return null;
  if (item === "output") {
    const { told } = view;
    return told && { path: "terminal/output", version: "", kind: "told", ...told };
  }
  if (page === "cluster") {
    const job = d.cluster.data?.jobs.find(({ id }) => id === item);
    const about = `End of the log, job ${item}`;
    const title = job?.name ?? item;
    return { path: `cluster/${item}`, version: logVersion(d, job), title, about, kind: "log" };
  }
  if (page !== "mistral") return null;
  const task = tasksOf(d, store.tasks).find(({ id }) => id === item);
  const kind = task?.result?.kind ?? null;
  const about = task?.kind ?? "Task";
  return { path: `mistral/${item}`, version: "", title: task?.title ?? item, about, kind };
}

export const Sheet = ({ d, reading }: { d: Dashboard; reading: Reading | null }) => (
  <Modal class="sheet" title="sheet-title" content={reading} onClose={closeSheet}>
    {(shown) =>
      shown.text === undefined ? (
        <Content key={shown.path} d={d} reading={shown} />
      ) : (
        <Body reading={shown} kind="told" text={shown.text} end={null}>
          {null}
        </Body>
      )
    }
  </Modal>
);

function Content({ d, reading }: { d: Dashboard; reading: Reading }) {
  const text = useText(reading.path, reading.version);
  const kind = reading.kind ?? (text?.startsWith("diff --git ") ? "patch" : "text");
  return (
    <Body
      reading={reading}
      kind={kind}
      text={text ?? null}
      // Not before the text: the button would go down under the finger when it comes.
      end={
        text !== undefined && (
          <SeenButton d={d} link={reading.path}>
            {kind === "log" ? "Mark as seen" : "Mark as reviewed"}
          </SeenButton>
        )
      }
    >
      {text === undefined && <Coming />}
      {text === null && <p class="none">This text cannot be read for now.</p>}
    </Body>
  );
}

/** The place of the lines, when they take more than a moment. */
const Coming = () => (
  <div class="coming" aria-busy="true">
    <Said>Reading the text</Said>
    <i />
    <i />
    <i />
    <i />
    <i />
  </div>
);

interface Part {
  title: ComponentChildren;
  body: () => ComponentChildren;
}

function partsOf(text: string, kind: Kind): { parts: Part[]; size: ComponentChildren } {
  if (kind === "patch") {
    const files = parsePatch(text);
    const sum = (key: "added" | "removed") => files.reduce((total, file) => total + file[key], 0);
    return {
      size: (
        <>
          {some(files.length, "file")}, <Changes added={sum("added")} removed={sum("removed")} />
        </>
      ),
      parts: files.map((file) => ({
        title: <Breakable text={file.name} />,
        body: () => (
          <section class="fi">
            <h3>
              <span>
                <Breakable text={file.name} />
              </span>
              <small>
                <Changes added={file.added} removed={file.removed} />
              </small>
            </h3>
            <pre tabIndex={0}>
              {file.lines.map((line, i) => (
                <PatchLine key={i} line={line} />
              ))}
            </pre>
          </section>
        ),
      })),
    };
  }
  const sections = parseProse(text);
  return {
    size: some(text.split(/\s+/).filter(Boolean).length, "word"),
    parts: sections.map((section, i) => ({
      title: plain(section.title) || (i ? "…" : "Start"),
      body: () => <SectionView section={section} />,
    })),
  };
}

function Body(props: {
  reading: Reading;
  kind: Kind;
  text: string | null;
  end: ComponentChildren;
  children: ComponentChildren;
}) {
  const { reading, kind, text } = props;
  const box = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(STEP);
  const [asked, setAsked] = useState<number | null>(null);
  const isLog = kind === "log";
  const isRaw = isLog || kind === "told";

  // The page only has the end of a log. When it grows, lines leave its start: each one that stays
  // keeps its element, and the one that is read keeps its place.
  const lines = useMemo(() => (isRaw && text ? text.split("\n") : []), [isRaw, text]);
  const log = useRef({ lines, gone: 0 });
  // The end is what says why the job stopped: it stays there, except when it is read higher.
  const isAtEnd = useRef(isLog);
  const held = useRef<{ line: Element; top: number } | null>(null);
  if (lines !== log.current.lines) {
    log.current = { lines, gone: log.current.gone + linesGone(log.current.lines, lines) };
    held.current = isAtEnd.current ? null : firstSeen(box.current);
  }
  useLayoutEffect(() => {
    const { line, top = 0 } = held.current ?? {};
    held.current = null;
    if (line?.isConnected) box.current?.scrollBy(0, Math.round(line.getBoundingClientRect().top - top));
    else if (isAtEnd.current) toEnd(box.current);
  }, [lines]);
  useEffect(() => {
    if (isAtEnd.current) toEnd(box.current); // the sheet must be open to be scrolled
  }, []);
  useEffect(() => {
    if (asked === null) return;
    box.current?.querySelectorAll(".sec, .fi")[asked]?.scrollIntoView();
    setAsked(null);
  }, [asked]);

  const { parts, size } = useMemo(
    () => (text && !isRaw ? partsOf(text, kind) : { parts: [], size: null }),
    [text, kind, isRaw],
  );
  const isWide = !matchMedia("(max-width: 899px)").matches;
  /** To the start; from there, a log goes back to its end. */
  const pressTitle = () => {
    if (!box.current) return;
    const { scrollTop, scrollHeight } = box.current;
    const top = isLog && scrollTop < 4 ? scrollHeight : 0;
    box.current.scrollTo({ top, behavior: isStill() ? "auto" : "smooth" });
  };
  const share = text ? shareOf(reading.path, kind, text) : null;
  return (
    <>
      <div class="sh">
        <div onClick={pressTitle}>
          <h2 id="sheet-title" tabIndex={-1} autofocus>
            <Breakable text={reading.title} />
          </h2>
          <p>
            {isLog && text ? `Last ${num(lines.length)} lines, ${reading.about.split(", ")[1] ?? ""}` : reading.about}
            {size && <>, {size}</>}
          </p>
        </div>
        {text && <CopyButton text={text} />}
        {share && (
          <button class="act" onClick={share.run}>
            {share.name}
          </button>
        )}
        <button class="done" onClick={closeSheet}>
          Close
        </button>
      </div>
      <div
        class={`sb ${parts.length > 1 ? "with" : ""}`}
        ref={box}
        onScroll={({ currentTarget: { scrollTop, clientHeight, scrollHeight } }) => {
          isAtEnd.current = isLog && scrollTop + clientHeight > scrollHeight - 40;
        }}
      >
        {parts.length > 1 && (
          <details class="toc" open={isWide}>
            <summary>
              Contents <small>{parts.length}</small>
            </summary>
            <ol>
              {parts.map(({ title }, i) => (
                <li key={i}>
                  <button
                    onClick={(event) => {
                      setCount(Math.max(count, i + STEP));
                      setAsked(i);
                      const contents = event.currentTarget.closest("details");
                      if (contents && !isWide) contents.open = false;
                    }}
                  >
                    {title}
                  </button>
                </li>
              ))}
            </ol>
          </details>
        )}
        <div class="bd">
          {lines.length > 0 && (
            <pre tabIndex={0}>
              {lines.map((line, i) => (
                <LogLine key={log.current.gone + i} line={line} />
              ))}
            </pre>
          )}
          <div class={kind === "text" ? "prose" : ""}>
            {parts.slice(0, count).map(({ body }, i) => (
              <Fragment key={i}>{body()}</Fragment>
            ))}
          </div>
          {parts.length > count && (
            <button
              class="all"
              onClick={() => {
                setCount(count + STEP);
              }}
            >
              {num(parts.length - count)} more {kind === "patch" ? "files" : "sections"}
            </button>
          )}
          {props.children}
          {props.end}
        </div>
      </div>
    </>
  );
}

const toEnd = (sheet: Element | null) => {
  sheet?.scrollTo(0, sheet.scrollHeight);
};

/** The first line of a log that is seen. */
function firstSeen(sheet: Element | null): { line: Element; top: number } | null {
  if (!sheet) return null;
  const start = sheet.getBoundingClientRect().top;
  for (const line of sheet.querySelector("pre")?.children ?? []) {
    const { top, bottom } = line.getBoundingClientRect();
    if (bottom > start) return { line, top };
  }
  return null;
}

/** A phone hands a file to another app; a computer puts it in a folder. */
function shareOf(path: string, kind: Kind, text: string): { name: string; run: () => void } {
  const extension = { log: "log", told: "txt", patch: "patch", text: "md" }[kind];
  const name = `${path.split("/")[1] ?? "text"}.${extension}`;
  const fileOf = (content: string) => new File([content], name, { type: "text/plain" });
  // Asked with an empty one: the text is only copied when it leaves.
  if (isTouch() && "canShare" in navigator && navigator.canShare({ files: [fileOf("")] })) {
    return {
      name: "Share",
      run: () => {
        // Refused when the user closes the window of the system: nothing to say.
        navigator.share({ files: [fileOf(text)] }).catch(() => undefined);
      },
    };
  }
  return {
    name: "Download",
    run: () => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(fileOf(text));
      link.download = name;
      link.click();
      setTimeout(() => {
        URL.revokeObjectURL(link.href);
      }, 60_000); // the browser may ask the user first
    },
  };
}
