import { useState } from "preact/hooks";
import { backUp } from "../app/orders";

export function BackupNow({ words }: { words: string | null }) {
  const [isBusy, setBusy] = useState(false);
  if (words) return <span class="sent-now">{words}</span>;
  return (
    <button
      class="act"
      disabled={isBusy}
      onClick={() => {
        setBusy(true);
        void backUp().finally(() => {
          setBusy(false);
        });
      }}
    >
      Back up now
    </button>
  );
}
