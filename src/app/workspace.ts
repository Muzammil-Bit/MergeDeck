import type { CSSProperties } from "react";
import type { Zone } from "../types";

// A layout is a tree. Leaves show one repository, branches split the space in two.
export interface Leaf {
  key: number;
  id: number;
}
export interface Split {
  /** 1 puts both parts side by side, 2 on top of each other. */
  axis: 1 | 2;
  ratio: number;
  first: Layout;
  second: Layout;
}
export type Layout = Leaf | Split;
export interface Workspace {
  root: Layout;
  /** The key of the focused leaf. */
  focus: number;
}
export interface Size {
  width: number;
  height: number;
}

const leaf = (key: number, id: number): Leaf => ({ key, id });
const isLeaf = (node: Layout): node is Leaf => "id" in node;

export function createWorkspace(id: number): Workspace {
  return { root: leaf(0, id), focus: 0 };
}

export function leaves(node: Layout): Leaf[] {
  return isLeaf(node)
    ? [node]
    : [...leaves(node.first), ...leaves(node.second)];
}

export function validWorkspace(state: Workspace | null | undefined, ids: number[]) {
  const seen = new Set<number>(),
    keys = new Set<number>();
  function valid(node: Layout | null | undefined): boolean {
    if (!node || typeof node !== "object") return false;
    if (!isLeaf(node))
      return (
        [1, 2].includes(node.axis) &&
        node.ratio > 0 &&
        node.ratio < 100 &&
        valid(node.first) &&
        valid(node.second)
      );
    if (!Number.isInteger(node.key) || keys.has(node.key)) return false;
    if (!ids.includes(node.id) || seen.has(node.id)) return false;
    keys.add(node.key);
    seen.add(node.id);
    return true;
  }
  return !!state && valid(state.root) && keys.has(state.focus);
}

// A null value removes the target, and its sibling takes over the space.
export function replace(node: Layout, target: Layout, value: Layout): Layout;
export function replace(node: Layout, target: Layout, value: null): Layout | null;
export function replace(node: Layout, target: Layout, value: Layout | null): Layout | null {
  if (node === target) return value;
  if (isLeaf(node)) return node;
  const first = replace(node.first, target, value!);
  const second = replace(node.second, target, value!);
  if (!first || !second) return first || second;
  return { ...node, first, second };
}

// Focus the repository if it is on screen, otherwise show it in the focused pane.
export function show(state: Workspace, id: number): Workspace {
  const panes = leaves(state.root);
  const open = panes.find((p) => p.id === id);
  if (open) return { ...state, focus: open.key };
  const target = panes.find((p) => p.key === state.focus)!;
  return { ...state, root: replace(state.root, target, leaf(target.key, id)) };
}

export function closePane(state: Workspace, key: number): Workspace | null {
  const target = leaves(state.root).find((p) => p.key === key)!;
  const root = replace(state.root, target, null);
  if (!root) return null;
  const rest = leaves(root);
  return {
    root,
    focus: (rest.find((p) => p.key === state.focus) ?? rest[0]).key,
  };
}

// The drag preview and the committed drop use this same layout calculation.
export function move(state: Workspace, id: number, key: number, zone: Zone): Workspace | null {
  const panes = leaves(state.root);
  const target = panes.find((p) => p.key === key);
  const source = panes.find((p) => p.id === id);
  if (!target || source === target) return null;
  if (zone === "center") {
    let root = state.root;
    // Two visible repositories trade places.
    if (source) root = replace(root, source, leaf(source.key, target.id));
    return { root: replace(root, target, leaf(key, id)), focus: key };
  }
  // The target is still there, so something is left.
  const root = source ? replace(state.root, source, null)! : state.root;
  const added = leaf(Math.max(...panes.map((p) => p.key)) + 1, id);
  const before = zone === "left" || zone === "top";
  const branch: Split = {
    axis: zone === "left" || zone === "right" ? 1 : 2,
    first: before ? added : target,
    second: before ? target : added,
    ratio: 50,
  };
  return { root: replace(root, target, branch), focus: added.key };
}

export const paneMinimum = { width: 300, height: 200 };

export function minimumSize(node: Layout): Size {
  if (isLeaf(node)) return paneMinimum;
  const a = minimumSize(node.first),
    b = minimumSize(node.second);
  return node.axis === 1
    ? { width: a.width + b.width, height: Math.max(a.height, b.height) }
    : { width: Math.max(a.width, b.width), height: a.height + b.height };
}

interface Handle {
  node: Split;
  min: number;
  max: number;
  ratio: number;
  style: CSSProperties;
  start: number;
  size: number;
}

// Percentages keep the preview, panes and resize handles in the same coordinate system.
export function geometry(root: Layout, viewport: Partial<Size> = {}) {
  const minimum = minimumSize(root);
  const width = Math.max(viewport.width || 0, minimum.width);
  const height = Math.max(viewport.height || 0, minimum.height);
  const panes: (Leaf & { style: CSSProperties })[] = [],
    handles: Handle[] = [];
  function visit(node: Layout, x: number, y: number, w: number, h: number) {
    const style = {
      left: x + "%",
      top: y + "%",
      width: w + "%",
      height: h + "%",
    };
    if (isLeaf(node)) {
      panes.push({ ...node, style });
      return;
    }
    const vertical = node.axis === 1;
    const dimension = vertical ? "width" : "height";
    const pixels = (vertical ? width * w : height * h) / 100;
    const min = (100 * minimumSize(node.first)[dimension]) / pixels;
    const max = 100 - (100 * minimumSize(node.second)[dimension]) / pixels;
    const ratio = Math.max(min, Math.min(max, node.ratio));
    const dx = vertical ? (w * ratio) / 100 : 0;
    const dy = vertical ? 0 : (h * ratio) / 100;
    const handle: CSSProperties = { ...style, left: x + dx + "%", top: y + dy + "%" };
    if (vertical) delete handle.width;
    else delete handle.height;
    handles.push({
      node,
      min,
      max,
      ratio,
      style: handle,
      start: vertical ? x : y,
      size: vertical ? w : h,
    });
    visit(node.first, x, y, dx || w, dy || h);
    visit(node.second, x + dx, y + dy, w - dx, h - dy);
  }
  visit(root, 0, 0, 100, 100);
  return { panes, handles, minimum, width, height };
}
