import { type ComponentProps, useLayoutEffect, useRef } from "react";

/**
 * A few options beside each other, with one highlight behind them that slides to the picked one.
 * They are as wide as their names, so the place of the highlight has to be measured.
 */
export default function Slider({ picked, ...props }: ComponentProps<"div"> & { picked: unknown }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const { style, dataset } = box.current!;
    const option = box.current!.querySelector<HTMLElement>(':scope > :is([aria-pressed="true"], [aria-selected="true"], :has(:checked))');
    if (!option) return void delete dataset.at;
    const place = () => {
      style.setProperty("--x", option.offsetLeft + "px");
      style.setProperty("--width", option.offsetWidth + "px");
      // Only now is the highlight drawn, so it does not slide in when it first appears.
      dataset.at = "";
    };
    place();
    const observer = new ResizeObserver(place);
    for (const sibling of box.current!.children) observer.observe(sibling);
    return () => observer.disconnect();
  }, [picked]);
  return <div ref={box} {...props} />;
}
