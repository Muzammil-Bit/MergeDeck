import type { ReactNode, Ref } from "react";
import { Dnd } from "./dnd";
import { type Workspace, type geometry, replace } from "./workspace";
import { clamp } from "./limits";

/** The panes of the workspace and the handles between them. */
export default function Panes({
  viewport,
  layout,
  bounds,
  change,
  landing,
  children,
}: {
  viewport: Ref<HTMLElement>;
  layout: Workspace;
  bounds: ReturnType<typeof geometry>;
  change: (next: Workspace) => void;
  /** Where a dragged repository would open. */
  landing: { zone: string; label: string; style: ReturnType<typeof geometry>["panes"][number]["style"] } | null;
  children: (slot: number, id: number) => ReactNode;
}) {
  return (
    <main className="viewport" ref={viewport}>
      <div className="panes" style={{ minWidth: bounds.minimum.width, minHeight: bounds.minimum.height }}>
        {bounds.panes.map(({ key: slot, id, style }) => (
          <Dnd key={slot} drop={{ id: "slot:" + slot, data: { type: "pane", target: slot } }}>
            {({ ref }) => (
              <div className="slot" data-slot={slot} ref={ref} style={style}>
                {children(slot, id)}
              </div>
            )}
          </Dnd>
        ))}
        {bounds.handles.map(
          ({ node, style, start, size, min, max, ratio }, i) => {
            const vertical = node.axis === 1;
            const set = (value: number) =>
              change({
                ...layout,
                root: replace(layout.root, node, {
                  ...node,
                  ratio: clamp(value, [min, max]),
                }),
              });
            return (
              <div
                key={i}
                className={"resize" + (vertical ? "" : " horizontal")}
                role="separator"
                aria-label="Resize panes"
                aria-orientation={vertical ? "vertical" : "horizontal"}
                aria-valuenow={Math.round(ratio)}
                tabIndex={0}
                style={style}
                onPointerDown={(e) =>
                  e.currentTarget.setPointerCapture(e.pointerId)
                }
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const b =
                    e.currentTarget.parentElement!.getBoundingClientRect();
                  const at = vertical
                    ? (e.clientX - b.left) / b.width
                    : (e.clientY - b.top) / b.height;
                  set(((100 * at - start) * 100) / size);
                }}
                onDoubleClick={() => set(50)}
                onKeyDown={(e) => {
                  const [less, more] = vertical
                    ? ["ArrowLeft", "ArrowRight"]
                    : ["ArrowUp", "ArrowDown"];
                  const step = e.key === less ? -4 : e.key === more ? 4 : 0;
                  if (step) set(ratio + step);
                }}
              />
            );
          },
        )}
        {landing && (
          <div className="dropzone" data-zone={landing.zone} style={landing.style}>
            <span>{landing.label}</span>
          </div>
        )}
      </div>
    </main>
  );
}
