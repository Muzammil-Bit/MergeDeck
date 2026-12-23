import { type HTMLAttributes, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Memory } from "../types";

interface Props extends Omit<HTMLAttributes<HTMLDivElement>, "children" | "onScroll"> {
  count: number;
  height: number;
  /** Where the scroll position is kept, and under which name. */
  memory?: Memory;
  place: string;
  /** The row to scroll into view. */
  reveal?: number;
  onEnd?: () => void;
  boxRef?: RefObject<HTMLDivElement | null>;
  before?: ReactNode;
  children: (row: number) => ReactNode;
}

// Keep only the visible rows plus a small scroll buffer in the DOM.
export default function Rows({
  count,
  height,
  className,
  memory,
  place,
  reveal,
  onEnd,
  boxRef,
  before,
  children,
  ...rest
}: Props) {
  const own = useRef<HTMLDivElement>(null);
  const ref = boxRef ?? own;
  const [top, setTop] = useState(() => (memory?.get(place) as number | undefined) ?? 0);
  const [size, setSize] = useState(600);
  useLayoutEffect(() => {
    if (top) ref.current!.scrollTop = top;
  }, []);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize(entry.contentRect.height),
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (reveal === undefined || !(reveal >= 0)) return;
    const box = ref.current!;
    const y = reveal * height;
    if (y < box.scrollTop) box.scrollTop = y;
    else if (y + height > box.scrollTop + box.clientHeight && box.clientHeight)
      box.scrollTop = y + height - box.clientHeight;
  }, [reveal, height]);
  const start = Math.max(0, Math.min(Math.floor(top / height), count) - 8);
  const end = Math.min(count, Math.ceil((top + size) / height) + 8);
  // Ask for more well before the last row comes into view.
  const near = onEnd && end + 30 >= count;
  useEffect(() => {
    if (near) onEnd();
  }, [near, count]);
  const rows: ReactNode[] = [];
  for (let i = start; i < end; i++) rows.push(children(i));
  return (
    <div
      {...rest}
      className={className}
      ref={ref}
      onScroll={(e) => {
        const next = e.currentTarget.scrollTop;
        memory?.set(place, next);
        setTop(next);
      }}
    >
      {before}
      <div className="rows" style={{ height: count * height }}>
        <div style={{ transform: `translateY(${start * height}px)` }}>{rows}</div>
      </div>
    </div>
  );
}
