import { type SyntheticEvent, useState } from "react";
import { problem } from "../data/repo";

/** Runs `save` once at a time, and only when the dialog is `ready` for it. A problem keeps the dialog open, so nothing has to be typed again. */
export function useSaving(save: () => Promise<unknown>, done: () => void, ready = true) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    clear: () => setError(null),
    async submit(e?: SyntheticEvent) {
      e?.preventDefault();
      if (busy || !ready) return;
      setBusy(true);
      setError(null);
      try {
        await save();
        done();
      } catch (e) {
        setError(problem(e).text);
        setBusy(false);
      }
    },
  };
}
