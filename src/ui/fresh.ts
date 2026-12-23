import { useEffect, useState } from "react";

const LASTS = 60_000;

/** True for a minute after `at`, so a result can stay on screen for a while. */
export function useFresh(at: number | null) {
  const [, redraw] = useState(0);
  const left = at === null ? 0 : at + LASTS - Date.now();
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => redraw((n) => n + 1), left + 50);
    return () => clearTimeout(timer);
  }, [at]);
  return left > 0;
}
