import { useEffect, useState } from "react";
import type { Announcements, DndContextProps, DragEndEvent, DragMoveEvent } from "@dnd-kit/core";
import type { Act } from "./actions";
import { dataOf, dragPoint, resetKeyPoint, underPoint, useRelaySensors, zoneAt } from "./dnd";
import { type Size, geometry, move } from "./workspace";
import { plural } from "../data/repo";
import type { DragData, Drop, Notify, PickBranch, Repo, Workspace } from "../types";

/** Announcements only know what is dragged and what is below it. */
type Dragging = Pick<DragMoveEvent, "active" | "over"> & Partial<DragMoveEvent>;

/** Drags repositories between panes, and commits within the history or onto the branch button. */
export function useDrag({
  repos,
  current,
  layout,
  viewport,
  limit,
  fits,
  act,
  repoOf,
  notify,
  pickBranch,
  changeLayout,
}: {
  repos: Repo[];
  /** The repository whose commits are on screen. */
  current: number;
  layout: Workspace;
  viewport: Size;
  /** Says why a pane cannot be split. */
  limit: string;
  fits: (next: Workspace) => boolean;
  act: Act;
  repoOf: (id: number) => Repo;
  notify: Notify;
  pickBranch: PickBranch;
  changeLayout: (next: Workspace) => void;
}) {
  const [hint, setHint] = useState<Drop | null>(null);
  const [moving, setMoving] = useState<DragData | null>(null);
  const sensors = useRelaySensors();
  const titleOf = (data: DragData | undefined) => {
    if (!data) return;
    // Only repositories and commits can be picked up.
    const r = "id" in data ? repos.find((r) => r.id === data.id) : undefined;
    if (data.type !== "commit") return r?.name;
    const { hash, hashes } = data;
    return hashes.length > 1 ? plural(hashes.length, "commit") : r?.log?.commits.find((c) => c.hash === hash)?.title;
  };
  const heldBy = (e: Pick<Dragging, "active">) => dataOf(e.active);
  const under = (e: Dragging) => dataOf(e.over);
  // Commits move within the list or onto the branch button. Repositories move between panes.
  function planCommit(e: Dragging, from: Extract<DragData, { type: "commit" }>): Drop | null {
    const to = under(e);
    if (to?.type === "branches") return { branch: true };
    if (to?.type !== "commit" || from.hashes.includes(to.hash)) return null;
    const { top, height } = e.over!.rect;
    const y = (dragPoint(e)!.y - top) / height;
    return { commit: to.hash, zone: y < 0.25 ? "above" : y > 0.75 ? "below" : "onto" };
  }
  function plan(e: Dragging): Drop | null {
    const from = heldBy(e);
    if (from?.type === "commit") return planCommit(e, from);
    const to = under(e);
    if (from?.type !== "repo" || to?.type !== "pane") return null;
    const { target } = to;
    const zone = zoneAt(dragPoint(e), e.over?.rect);
    const next = move(layout, from.id, target, zone);
    if (!next) return null;
    return fits(next) ? { zone, target, next } : { blocked: true };
  }
  function dropCommits({ hashes, id }: Extract<DragData, { type: "commit" }>, drop: Drop) {
    const target = repoOf(id);
    const { commits, more } = target.log!;
    const chosen = commits.filter((c) => hashes.includes(c.hash));
    if (drop.branch) return pickBranch("cherryPick", chosen);
    const onto = commits.find((c) => c.hash === drop.commit)!;
    if (drop.zone === "onto") return act.squash(target, chosen, onto);
    // The commit that ends up right below the moved ones.
    let below = commits.indexOf(onto) + (drop.zone === "below" ? 1 : 0);
    while (hashes.includes(commits[below]?.hash)) below++;
    if (!commits[below] && more) return notify("Scroll further down before you move a commit there.");
    act.reorder(target, chosen, commits[below]);
  }
  const zones: Record<NonNullable<Drop["zone"]>, string> = {
    center: "Open here",
    left: "Open to the left",
    right: "Open to the right",
    top: "Open above",
    bottom: "Open below",
    above: "Move above",
    below: "Move below",
    onto: "Squash into",
  };
  const track = (e: DragMoveEvent) => {
    const next = plan(e);
    if ((["zone", "target", "blocked", "commit", "branch"] as const).some((k) => next?.[k] !== hint?.[k])) setHint(next);
  };
  const stop = () => {
    setMoving(null);
    setHint(null);
  };
  const cursor = moving && (hint?.blocked ? "blocked" : hint?.branch ? "copy" : "move");
  useEffect(() => {
    if (!cursor) return;
    document.documentElement.dataset.drag = cursor;
    return () => {
      delete document.documentElement.dataset.drag;
    };
  }, [cursor]);
  const target = hint?.next;
  const spot = target && geometry(target.root, viewport).panes.find((p) => p.key === target.focus);
  const announcements: Announcements = {
    onDragStart: (e) =>
      `Picked up ${titleOf(heldBy(e))}. Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.`,
    onDragOver: (e) => {
      const drop = plan(e);
      if (drop?.commit) return (drop.zone ? zones[drop.zone] : "") + " " + titleOf({ type: "commit", id: current, hash: drop.commit, hashes: [drop.commit] });
      if (drop?.branch) return "Copy to a branch";
      return drop?.blocked ? limit : drop?.zone ? zones[drop.zone] : "No drop target";
    },
    onDragEnd: (e) => (plan(e) && !plan(e)?.blocked ? "Dropped " : "Cancelled moving ") + titleOf(heldBy(e)),
    onDragCancel: (e) => "Cancelled moving " + titleOf(heldBy(e)),
  };
  const context: DndContextProps = {
    sensors,
    collisionDetection: underPoint,
    autoScroll: false,
    accessibility: {
      announcements,
      screenReaderInstructions: {
        draggable: "Press M to pick up. Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.",
      },
    },
    onDragStart: (e) => {
      resetKeyPoint();
      setMoving(heldBy(e) ?? null);
    },
    onDragMove: track,
    onDragOver: track,
    onDragEnd: (e: DragEndEvent) => {
      const drop = plan(e);
      const from = heldBy(e);
      stop();
      if (drop?.next) changeLayout(drop.next);
      else if (drop?.blocked) notify(limit);
      else if (drop && from?.type === "commit") dropCommits(from, drop);
    },
    onDragCancel: stop,
  };
  return {
    context,
    hint,
    moving,
    title: moving && titleOf(moving),
    /** Where a dragged repository would open. */
    landing: spot && hint?.zone ? { zone: hint.zone, label: zones[hint.zone], style: spot.style } : null,
  };
}
