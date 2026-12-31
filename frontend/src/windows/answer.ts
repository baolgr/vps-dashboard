/** What a part of the page needs from the server before it can be used. */

import { useEffect, useRef, useState } from "preact/hooks";
import { reason } from "../api/control";

/** Seconds before it is asked again: the network may have been away for a moment. */
const AGAIN = 3;

/** Asked again until it comes. `turn`: another one is needed each time that it changes; `null`: none
 * is. The last one is given until then, and `isNew` says which one it is. */
export function useAnswer<Answer>(get: () => Promise<Answer>, turn: number | null = 0) {
  const [last, setLast] = useState<{ answer: Answer; turn: number } | null>(null);
  const [problem, setProblem] = useState("");
  const latest = useRef(get);
  latest.current = get;
  useEffect(() => {
    if (turn === null) return;
    let timer = 0;
    let isOver = false;
    const again = () => {
      clearTimeout(timer);
      if (isOver) return;
      latest.current().then(
        (answer) => {
          if (isOver) return;
          isOver = true;
          setProblem("");
          setLast({ answer, turn });
        },
        (why: unknown) => {
          if (isOver) return;
          setProblem(reason(why));
          timer = window.setTimeout(again, AGAIN * 1000);
        },
      );
    };
    again();
    addEventListener("online", again);
    return () => {
      isOver = true;
      clearTimeout(timer);
      removeEventListener("online", again);
    };
  }, [turn]);
  return { answer: last?.answer ?? null, isNew: last?.turn === turn, problem };
}
