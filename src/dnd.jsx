import { useCallback } from "react";
import {
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
} from "@dnd-kit/core";

// One element can be a drag source, a drop target, or both (tabs are both).
// The render prop gets a ref, the sensor listeners and the drag state.
export function Dnd({ drag, drop, children }) {
  const source = useDraggable({
    id: drag?.id ?? "drop-only:" + drop.id,
    data: drag?.data,
    disabled: !drag,
  });
  const target = useDroppable({
    id: drop?.id ?? "drag-only:" + drag.id,
    data: drop?.data,
    disabled: !drop,
  });
  const { setNodeRef: setSource } = source,
    { setNodeRef: setTarget } = target;
  const ref = useCallback(
    (node) => {
      setSource(node);
      setTarget(node);
    },
    [setSource, setTarget],
  );
  return children({
    ref,
    listeners: drag ? source.listeners : {},
    describedBy: drag ? source.attributes["aria-describedby"] : undefined,
    dragging: source.isDragging,
  });
}

// Which part of a pane a point is over: an edge splits, the middle replaces.
export function zoneAt(point, rect) {
  if (!point || !rect?.width || !rect?.height) return "center";
  const x = (point.x - rect.left) / rect.width,
    y = (point.y - rect.top) / rect.height;
  const [zone, d] = Object.entries({
    left: x,
    right: 1 - x,
    top: y,
    bottom: 1 - y,
  }).sort((a, b) => a[1] - b[1])[0];
  return d < 0.18 ? zone : "center";
}

const center = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

// The spot a keyboard drag last snapped to. dnd-kit measures the preview after
// it moves, so reading its rect would lag one key press behind.
let keyPoint = null;
export function resetKeyPoint() {
  keyPoint = null;
}

// Where the drag is now: the pointer for mouse and touch, the preview's centre for the keyboard.
export function dragPoint({ active, activatorEvent, delta }) {
  const start = activatorEvent?.touches?.[0] ?? activatorEvent;
  if (start && "clientX" in start)
    return { x: start.clientX + delta.x, y: start.clientY + delta.y };
  const rect = active.rect.current.translated;
  return keyPoint ?? (rect ? center(rect) : null);
}

// The smallest drop target under the point wins, so a tab beats the pane around it.
export function underPoint({
  pointerCoordinates,
  collisionRect,
  droppableRects,
  droppableContainers,
}) {
  const p = pointerCoordinates ?? keyPoint ?? center(collisionRect);
  const contains = (r) =>
    r && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
  return droppableContainers
    .map((c) => ({ c, r: droppableRects.get(c.id) }))
    .filter(({ c, r }) => {
      if (!contains(r)) return false;
      // A scrolled tab can extend over its neighbor in the measured rectangles.
      const data = c.data.current;
      return (
        data?.type !== "tab" ||
        contains(droppableRects.get("strip:" + data.target))
      );
    })
    .sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height)
    .map(({ c, r }) => ({
      id: c.id,
      data: { droppableContainer: c, value: r },
    }));
}

// Arrow keys jump between the drop spots of each pane (middle and four edges)
// instead of nudging the preview a few pixels at a time.
const spots = [
  [0.5, 0.55],
  [0.1, 0.55],
  [0.9, 0.55],
  [0.5, 0.16],
  [0.5, 0.9],
];
const arrows = {
  ArrowRight: [1, 0],
  ArrowLeft: [-1, 0],
  ArrowDown: [0, 1],
  ArrowUp: [0, -1],
};
function snapToSpots(event, { context }) {
  const dir = arrows[event.code],
    { collisionRect, droppableRects, droppableContainers } = context;
  if (!dir || !collisionRect) return;
  event.preventDefault();
  const from = keyPoint ?? center(collisionRect);
  let best,
    score = Infinity;
  for (const c of droppableContainers.getEnabled()) {
    if (c.data.current?.type !== "pane") continue;
    const r = droppableRects.get(c.id);
    if (!r) continue;
    for (const [fx, fy] of spots) {
      const strip = droppableRects.get("strip:" + c.data.current.target);
      const top = strip?.bottom ?? r.top;
      const dx = r.left + r.width * fx - from.x,
        dy = top + (r.bottom - top) * fy - from.y,
        along = dx * dir[0] + dy * dir[1],
        across = Math.abs(dx * dir[1] - dy * dir[0]);
      if (along > 4 && along + across * 2 < score) {
        score = along + across * 2;
        best = { x: from.x + dx, y: from.y + dy };
      }
    }
  }
  if (!best) return;
  keyPoint = best;
  return {
    x: best.x - collisionRect.width / 2,
    y: best.y - collisionRect.height / 2,
  };
}

export function useRelaySensors() {
  return useSensors(
    // A short move before a drag starts keeps plain clicks working.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A long press on touch, so the sidebar still scrolls with a swipe.
    useSensor(TouchSensor, {
      activationConstraint: { delay: 220, tolerance: 6 },
    }),
    // M picks up the focused repository; Enter and Space stay free for clicking.
    useSensor(KeyboardSensor, {
      keyboardCodes: {
        start: ["KeyM"],
        cancel: ["Escape"],
        end: ["Enter", "Space", "KeyM"],
      },
      coordinateGetter: snapToSpots,
    }),
  );
}
