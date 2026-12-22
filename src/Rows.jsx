import { useEffect, useLayoutEffect, useRef, useState } from "react";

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
}) {
  const own = useRef(null);
  const ref = boxRef ?? own;
  const [top, setTop] = useState(() => memory?.get(place) ?? 0);
  const [size, setSize] = useState(600);
  useLayoutEffect(() => {
    if (top) ref.current.scrollTop = top;
  }, []);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize(entry.contentRect.height),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!(reveal >= 0)) return;
    const box = ref.current;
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
  const rows = [];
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
