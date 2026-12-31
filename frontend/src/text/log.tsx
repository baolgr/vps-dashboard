/** The end of the log of a job. */

/** The words of a failure, in Python, in Slurm and in most programs. */
const FAILURE =
  /\b(\w*(Error|Exception)|Traceback|FATAL|fatal error|Killed|oom.kill\w*|CANCELLED|Segmentation fault)\b/;

/** How many lines have left the start of a log that grows. Its last line may have changed. */
export function linesGone(before: string[], now: string[]): number {
  for (let gone = 0; gone < before.length - 1; gone++) {
    if (before.slice(gone, -1).every((line, i) => line === now[i])) return gone;
  }
  return before.length;
}

export const LogLine = ({ line }: { line: string }) => (
  <span class={FAILURE.test(line) ? "e" : undefined}>{line || " "}</span>
);
