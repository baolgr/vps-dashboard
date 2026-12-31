/** What is written and not sent, and would be lost with the page: it is not loaded again by itself
 * while there is some. Each form says whether it has any. */

const forms = new Set<() => boolean>();

/** Gives the way to stop asking it. */
export function holdsText(isWritten: () => boolean): () => void {
  forms.add(isWritten);
  return () => {
    forms.delete(isWritten);
  };
}

export const hasUnsent = () => [...forms].some((isWritten) => isWritten());
