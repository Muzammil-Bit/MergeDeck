import { type ReactNode, useCallback } from "react";
import {
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  type Active,
  type ClientRect,
  type CollisionDetection,
  type DraggableSyntheticListeners,
  type Over,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import type { DragData, Zone } from "../types";

interface Point {
  x: number;
  y: number;
}

// One element can be a drag source, a drop target, or both.
// The render prop gets a ref, the sensor listeners and the drag state.
interface Handles {
  ref: (node: HTMLElement | null) => void;
  listeners: DraggableSyntheticListeners;
  describedBy: string | undefined;
  dragging: boolean;
}
export function Dnd({
  drag,
  drop,
  children,
}: {
  drag?: { id: string; data: DragData };
  drop?: { id: string; data?: DragData; disabled?: boolean };
  children: (handles: Handles) => ReactNode;
}) {
  const source = useDraggable({
    id: drag?.id ?? "drop-only:" + drop?.id,
    data: drag?.data,
    disabled: !drag,
  });
  const target = useDroppable({
    id: drop?.id ?? "drag-only:" + drag?.id,
    data: drop?.data,
    disabled: !drop || drop.disabled,
  });
  const { setNodeRef: setSource } = source,
    { setNodeRef: setTarget } = target;
  const ref = useCallback(
    (node: HTMLElement | null) => {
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

/** What an item said about itself in `Dnd`. The library itself does not know the type. */
export const dataOf = (item: Pick<Active | Over, "data"> | null | undefined) => item?.data.current as DragData | undefined;

// Which part of a pane a point is over: an edge splits, the middle replaces.
export function zoneAt(point: Point | null, rect: ClientRect | null | undefined): Zone {
  if (!point || !rect?.width || !rect?.height) return "center";
  const x = (point.x - rect.left) / rect.width,
    y = (point.y - rect.top) / rect.height;
  const edges: [Zone, number][] = [
    ["left", x],
    ["right", 1 - x],
    ["top", y],
    ["bottom", 1 - y],
  ];
  const [zone, d] = edges.sort((a, b) => a[1] - b[1])[0];
  return d < 0.18 ? zone : "center";
}

const center = (r: ClientRect): Point => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

// The spot a keyboard drag last snapped to. dnd-kit measures the preview after
// it moves, so reading its rect would lag one key press behind.
let keyPoint: Point | null = null;
export function resetKeyPoint() {
  keyPoint = null;
}

/** Announcements for screen readers know no more than what is dragged. */
interface Dragged {
  active: Active;
  activatorEvent?: Event | null;
  delta?: Point;
}

// Where the drag is now: the pointer for mouse and touch, the preview's centre for the keyboard.
export function dragPoint({ active, activatorEvent, delta = { x: 0, y: 0 } }: Dragged): Point | null {
  const event = activatorEvent as TouchEvent | MouseEvent | KeyboardEvent | null | undefined;
  const start = (event && "touches" in event && event.touches[0]) || event;
  if (start && "clientX" in start)
    return { x: start.clientX + delta.x, y: start.clientY + delta.y };
  const rect = active.rect.current.translated;
  return keyPoint ?? (rect ? center(rect) : null);
}

// The pane under the point is the target.
export const underPoint: CollisionDetection = ({
  active,
  pointerCoordinates,
  collisionRect,
  droppableRects,
  droppableContainers,
}) => {
  const p = pointerCoordinates ?? keyPoint ?? center(collisionRect);
  // Commits drop onto commits and the branch button, repositories onto panes.
  const commit = dataOf(active)?.type === "commit";
  return droppableContainers
    .filter((c) => (dataOf(c)?.type === "pane") !== commit)
    .flatMap((c) => {
      const r = droppableRects.get(c.id);
      return r ? [{ c, r }] : [];
    })
    .filter(({ r }) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom)
    .map(({ c, r }) => ({
      id: c.id,
      data: { droppableContainer: c, value: r },
    }));
};

// Arrow keys jump between the drop spots of each pane (middle and four edges)
// instead of nudging the preview a few pixels at a time.
const spots = [
  [0.5, 0.55],
  [0.1, 0.55],
  [0.9, 0.55],
  [0.5, 0.16],
  [0.5, 0.9],
];
const arrows: Record<string, number[]> = {
  ArrowRight: [1, 0],
  ArrowLeft: [-1, 0],
  ArrowDown: [0, 1],
  ArrowUp: [0, -1],
};
const snapToSpots: KeyboardCoordinateGetter = (event, { context }) => {
  const dir = arrows[event.code],
    { collisionRect, droppableRects, droppableContainers } = context;
  if (!dir || !collisionRect) return;
  event.preventDefault();
  const from = keyPoint ?? center(collisionRect);
  let best: Point | undefined,
    score = Infinity;
  for (const c of droppableContainers.getEnabled()) {
    if (dataOf(c)?.type !== "pane") continue;
    const r = droppableRects.get(c.id);
    if (!r) continue;
    for (const [fx, fy] of spots) {
      const dx = r.left + r.width * fx - from.x,
        dy = r.top + r.height * fy - from.y,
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
};

export function useRelaySensors() {
  return useSensors(
    // A short move before a drag starts keeps plain clicks working.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A long press on touch, so lists still scroll with a swipe.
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
