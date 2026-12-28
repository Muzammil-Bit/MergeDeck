import { type ReactNode, createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

// How long the old content stays before the new one shows that it is loading.
const PATIENCE = 300;

/** Counts what is still loading. */
const Waiting = createContext<((change: 1 | -1) => void) | null>(null);

/** Stands in for content that is being read, and tells the `Steady` around it to wait. */
export function Loading() {
  const wait = useContext(Waiting);
  useLayoutEffect(() => {
    wait?.(1);
    return () => wait?.(-1);
  }, [wait]);
  return (
    <div className="empty">
      <span className="late">Loading…</span>
    </div>
  );
}

function Layer({ pending, settled, children }: { pending: boolean; settled: () => void; children: ReactNode }) {
  const outer = useContext(Waiting);
  const count = useRef(0);
  const latest = useRef(settled);
  latest.current = settled;
  const [wait] = useState(() => (change: 1 | -1) => {
    count.current += change;
    outer?.(change);
    // One thing that loads can make place for the next. Only what is left after both counts.
    queueMicrotask(() => count.current || latest.current());
  });
  useLayoutEffect(() => {
    if (!count.current) latest.current();
  }, []);
  return (
    <Waiting value={wait}>
      <div className={"layer" + (pending ? " pending" : "")}>{children}</div>
    </Waiting>
  );
}

/** Keeps the content of the last `id` on screen until the content of a new one is ready, so nothing flashes in between. */
export function Steady({ id, children }: { id: string; children: ReactNode }) {
  const [shown, setShown] = useState(id);
  const last = useRef({ id, children });
  const newest = useRef(id);
  // Set here, because a layer can be ready before the effects below run.
  newest.current = id;
  // Something can become ready just as the user goes back. What is on screen then is still the right one.
  const back = shown !== id && last.current.id === id;
  if (back) setShown(id);
  const waiting = shown !== id && !back;
  useLayoutEffect(() => {
    if (!waiting) last.current = { id, children };
  });
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setShown(id), PATIENCE);
    return () => clearTimeout(timer);
  }, [id, waiting]);
  const layer = (key: string, content: ReactNode) => (
    <Layer key={key} pending={waiting && key === id} settled={() => key === newest.current && setShown(key)}>
      {content}
    </Layer>
  );
  return (
    <>
      {waiting && layer(last.current.id, last.current.children)}
      {layer(id, children)}
    </>
  );
}
