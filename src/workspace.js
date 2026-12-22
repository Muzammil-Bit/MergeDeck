// A layout is a tree. Leaves show one repository, branches split the space in two.
const leaf = (key, id) => ({ key, id });
const isLeaf = (node) => "id" in node;

export function createWorkspace(id) {
  return { root: leaf(0, id), focus: 0 };
}

export function leaves(node) {
  return isLeaf(node)
    ? [node]
    : [...leaves(node.first), ...leaves(node.second)];
}

export function validWorkspace(state, ids) {
  const seen = new Set(),
    keys = new Set();
  function valid(node) {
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
  return valid(state?.root) && keys.has(state.focus);
}

// A null value removes the target, and its sibling takes over the space.
export function replace(node, target, value) {
  if (node === target) return value;
  if (isLeaf(node)) return node;
  const first = replace(node.first, target, value);
  const second = replace(node.second, target, value);
  if (!first || !second) return first || second;
  return { ...node, first, second };
}

// Focus the repository if it is on screen, otherwise show it in the focused pane.
export function show(state, id) {
  const panes = leaves(state.root);
  const open = panes.find((p) => p.id === id);
  if (open) return { ...state, focus: open.key };
  const target = panes.find((p) => p.key === state.focus);
  return { ...state, root: replace(state.root, target, leaf(target.key, id)) };
}

export function closePane(state, key) {
  const target = leaves(state.root).find((p) => p.key === key);
  const root = replace(state.root, target, null);
  if (!root) return null;
  const rest = leaves(root);
  return {
    root,
    focus: (rest.find((p) => p.key === state.focus) ?? rest[0]).key,
  };
}

// The drag preview and the committed drop use this same layout calculation.
export function move(state, id, key, zone) {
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
  const root = source ? replace(state.root, source, null) : state.root;
  const added = leaf(Math.max(...panes.map((p) => p.key)) + 1, id);
  const before = zone === "left" || zone === "top";
  const branch = {
    axis: zone === "left" || zone === "right" ? 1 : 2,
    first: before ? added : target,
    second: before ? target : added,
    ratio: 50,
  };
  return { root: replace(root, target, branch), focus: added.key };
}

export const paneMinimum = { width: 300, height: 200 };

export function minimumSize(node) {
  if (isLeaf(node)) return paneMinimum;
  const a = minimumSize(node.first),
    b = minimumSize(node.second);
  return node.axis === 1
    ? { width: a.width + b.width, height: Math.max(a.height, b.height) }
    : { width: Math.max(a.width, b.width), height: a.height + b.height };
}

// Percentages keep the preview, panes and resize handles in the same coordinate system.
export function geometry(root, viewport = {}) {
  const minimum = minimumSize(root);
  const width = Math.max(viewport.width || 0, minimum.width);
  const height = Math.max(viewport.height || 0, minimum.height);
  const panes = [],
    handles = [];
  function visit(node, x, y, w, h) {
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
    const handle = { ...style, left: x + dx + "%", top: y + dy + "%" };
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
