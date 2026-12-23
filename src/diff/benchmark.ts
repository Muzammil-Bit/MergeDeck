import { useEffect } from "react";
import { emit } from "@tauri-apps/api/event";

const timings: number[] = [];
let start: number | undefined;

// The fixture has two 10k-line files. Wait through a paint before measuring
// the next selection, including both React and WebView rendering work.
export function Benchmark({ file, lines, update }: { file: string; lines: number | undefined; update: (changes: { file: string }) => void }) {
  useEffect(() => {
    if (!lines || lines < 10000) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const now = performance.now();
        if (start === undefined) emit("relay-sample", "ready");
        else timings.push(Math.round((now - start) * 10) / 10);
        if (timings.length === 21) {
          emit("relay-sample", timings);
          return;
        }
        start = performance.now();
        update({
          file: file === "0000.txt" ? "0001.txt" : "0000.txt",
        });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [file, lines]);
  return null;
}
