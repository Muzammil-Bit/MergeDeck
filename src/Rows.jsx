import { useEffect, useLayoutEffect, useRef, useState } from "react";

// Keep only the visible rows plus a small scroll buffer in the DOM.
export default function Rows({
  items,
  height,
  className,
  memory,
  place,
  reveal,
  children,
  ...rest
}) {
  const ref = useRef(null);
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
  const start = Math.max(0, Math.floor(top / height) - 8);
  const end = Math.ceil((top + size) / height) + 8;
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
      <div className="rows" style={{ height: items.length * height }}>
        <div style={{ transform: `translateY(${start * height}px)` }}>
          {items.slice(start, end).map((item, i) => children(item, start + i))}
        </div>
      </div>
    </div>
  );
}
