// Only leaves own tabs. Removing a last tab collapses its split.
const pane = (key, tabs, active = tabs[0]) => ({ key, tabs, active });
const split = (axis, first, second) => ({ axis, first, second, ratio: 50 });
export const initialWorkspace = {
  root: split(1, pane(0, [0, 2]), pane(1, [1, 3])),
  focus: 0,
};

export function leaves(node) {
  return node.tabs ? [node] : [...leaves(node.first), ...leaves(node.second)];
}

export function replace(node, target, value) {
  if (node === target) return value;
  if (node.tabs) return node;
  const first = replace(node.first, target, value);
  const second = replace(node.second, target, value);
  if (!first || !second) return first || second;
  return { ...node, first, second };
}

function without(node, id) {
  const i = node.tabs.indexOf(id);
  if (i < 0) return node;
  const tabs = node.tabs.filter((v) => v !== id);
  if (!tabs.length) return null;
  return pane(
    node.key,
    tabs,
    node.active === id ? (tabs[i] ?? tabs[i - 1]) : node.active,
  );
}

export function closeTab(state, id) {
  const source = leaves(state.root).find((p) => p.tabs.includes(id));
  const root = replace(state.root, source, without(source, id));
  if (!root) return null;
  const panes = leaves(root);
  const focus = panes.find((p) => p.key === state.focus)?.key ?? panes[0].key;
  return { root, focus, restore: state.restore && closeTab(state.restore, id) };
}

export function zoom(state, key) {
  const panes = leaves(state.root);
  if (panes.length === 1) {
    if (!state.restore) return state;
    const active = panes[0].active;
    const target = leaves(state.restore.root).find((p) =>
      p.tabs.includes(active),
    );
    return activate(state.restore, active, target?.key ?? state.restore.focus);
  }
  const active = panes.find((p) => p.key === key).active;
  return {
    root: pane(
      key,
      panes.flatMap((p) => p.tabs),
      active,
    ),
    focus: key,
    restore: state,
  };
}

export function activate(state, id, key) {
  const panes = leaves(state.root);
  const target =
    panes.find((p) => p.tabs.includes(id)) ?? panes.find((p) => p.key === key);
  const tabs = target.tabs.includes(id) ? target.tabs : [...target.tabs, id];
  const root = replace(state.root, target, pane(target.key, tabs, id));
  const restore =
    state.restore && activate(state.restore, id, state.restore.focus);
  return { root, focus: target.key, restore };
}

// The drag preview and the committed drop use this same layout calculation.
export function move(state, id, key, zone, index) {
  const panes = leaves(state.root);
  const target = panes.find((p) => p.key === key);
  const source = panes.find((p) => p.tabs.includes(id));
  if (!target) return null;
  let root = state.root;
  if (source && source !== target)
    root = replace(root, source, without(source, id));

  if (zone === "center" || zone === "insert") {
    if (source === target && zone === "center")
      return target.active === id ? null : activate(state, id, key);
    const tabs = target.tabs.filter((v) => v !== id);
    const offset = target.tabs.slice(0, index).filter((v) => v !== id).length;
    tabs.splice(offset, 0, id);
    if (source === target && tabs.every((v, i) => v === target.tabs[i]))
      return null;
    const active = source === target ? target.active : id;
    root = replace(root, target, pane(key, tabs, active));
    const restore =
      state.restore && activate(state.restore, id, state.restore.focus);
    return { root, focus: key, restore };
  }

  const remaining = without(target, id);
  if (!remaining) return null;
  const focus = Math.max(...panes.map((p) => p.key)) + 1;
  const added = pane(focus, [id]);
  const before = zone === "left" || zone === "top";
  const axis = zone === "left" || zone === "right" ? 1 : 2;
  const branch = before
    ? split(axis, added, remaining)
    : split(axis, remaining, added);
  return { root: replace(root, target, branch), focus };
}

export function openWorkspace(state, ids) {
  const others = leaves(state.root)
    .flatMap((p) => p.tabs)
    .filter((id) => !ids.includes(id));
  const tabs = [...ids, ...others];
  const group = (i) =>
    pane(
      i,
      tabs.filter((_, j) => j % 2 === i),
    );
  return { root: split(state.root.axis ?? 1, group(0), group(1)), focus: 0 };
}

// Percentages keep the preview, panes and resize handles in the same coordinate system.
export function geometry(root) {
  const panes = [],
    handles = [];
  function visit(node, x, y, w, h, stacked) {
    const style = {
      left: x + "%",
      top: y + "%",
      width: w + "%",
      height: h + "%",
    };
    if (node.tabs) {
      panes.push({ ...node, style, stacked });
      return;
    }
    const vertical = node.axis === 1;
    const dx = vertical ? (w * node.ratio) / 100 : 0;
    const dy = vertical ? 0 : (h * node.ratio) / 100;
    const handle = { ...style, left: x + dx + "%", top: y + dy + "%" };
    if (vertical) delete handle.width;
    else delete handle.height;
    handles.push({
      node,
      style: handle,
      start: vertical ? x : y,
      size: vertical ? w : h,
    });
    visit(node.first, x, y, dx || w, dy || h, stacked || !vertical);
    visit(node.second, x + dx, y + dy, w - dx, h - dy, stacked || !vertical);
  }
  visit(root, 0, 0, 100, 100, false);
  return { panes, handles };
}
