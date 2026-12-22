import { useState, useEffect, useRef } from "react";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { Checkbox } from "@base-ui/react/checkbox";
import { Button } from "@base-ui/react/button";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Columns2,
  PanelLeft,
  Search,
  Plus,
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitCommitHorizontal,
  X,
  Layers,
  PanelLeftClose,
} from "lucide-react";
import { DndContext, DragOverlay } from "@dnd-kit/core";
import {
  createWorkspace,
  validWorkspace,
  activate,
  move,
  closeTab,
  zoom,
  geometry,
  minimumSize,
  paneMinimum,
  replace,
} from "./workspace";
import { Pane } from "./pane";
import {
  Dnd,
  zoneAt,
  dragPoint,
  underPoint,
  resetKeyPoint,
  useRelaySensors,
} from "./dnd";
import { repos as demoRepos, initial, groups as demoGroups } from "./data";
function Tool({ label, icon: Icon, onClick }) {
  const props = {
    className: "tool",
    title: label,
    "aria-label": label,
    children: <Icon />,
  };
  return <Button {...props} onClick={onClick} />;
}
function RepoAvatar({ r }) {
  return (
    <span
      className="repo-avatar"
      aria-hidden="true"
      style={{ "--avatar": r.color }}
    >
      {r.monogram ?? r.name.slice(0, 2)}
    </span>
  );
}
function Branch({ r, update }) {
  return (
    <label className="branch">
      <GitBranch />
      <span>{r.branch}</span>
      <ChevronDown />
      <select
        aria-label={"Branch for " + r.name}
        value={r.branch}
        onChange={(e) => update({ branch: e.target.value })}
      >
        {[...new Set([demoRepos[r.id].branch, "main", "develop"])].map((b) => (
          <option key={b}>{b}</option>
        ))}
      </select>
    </label>
  );
}
function ViewSwitch({ label, value, onChange }) {
  const names = ["Changes", "History"];
  return (
    <BaseTabs.Root value={value} onValueChange={onChange}>
      <BaseTabs.List className="modes" aria-label={label}>
        {names.map((n) => (
          <BaseTabs.Tab value={n} key={n}>
            {n}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
    </BaseTabs.Root>
  );
}
function Include({ label, checked, onChange }) {
  const props = {
    "aria-label": label,
    className: "tick " + (checked ? "yes" : ""),
  };
  return (
    <Checkbox.Root {...props} checked={checked} onCheckedChange={onChange}>
      <Checkbox.Indicator>
        <Check />
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}
function Commit({ r, count, commit, update }) {
  const input = useRef();
  const go = () => (r.draft.trim() ? commit() : input.current.focus());
  const text = (
    <>
      <GitCommitHorizontal />
      Commit {count} file{count === 1 ? "" : "s"}
    </>
  );
  return (
    <>
      <input
        ref={input}
        aria-label={r.name + " summary"}
        value={r.draft}
        placeholder="Commit summary"
        onChange={(e) => update({ draft: e.target.value })}
        onKeyDown={(e) => e.key === "Enter" && go()}
      />
      <Button
        disabled={!count}
        data-ready={!!count && !!r.draft.trim()}
        onClick={go}
      >
        {text}
      </Button>
    </>
  );
}
const components = { Tool, Branch, ViewSwitch, Commit, Include, RepoAvatar };
function loadSession(repos, groups, layoutKey) {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(layoutKey));
  } catch {
    // Storage may be unavailable in a private window.
  }
  const layouts = groups.map((_, group) => {
    const ids = repos.filter((r) => r.group === group).map((r) => r.id);
    const previous = saved?.layouts?.[group];
    return validWorkspace(previous, ids)
      ? previous
      : createWorkspace(ids.slice(0, 4), innerWidth <= 540 ? 2 : 1);
  });
  const group =
    Number.isInteger(saved?.group) && layouts[saved.group] ? saved.group : 0;
  const positions = {};
  for (const { id } of repos) {
    const value = saved?.positions?.[id];
    positions[id] = ["right", "below"].includes(value) ? value : "auto";
  }
  return { group, layouts, positions };
}

export default function App({
  repos = demoRepos,
  groups = demoGroups,
  openFolder,
  onExitSample,
}) {
  const layoutKey = openFolder
    ? "relay.desktop-layouts.v1"
    : "relay.workspace-layouts.v1";
  const [folderError, setFolderError] = useState("");
  const [session, setSession] = useState(() =>
      loadSession(repos, groups, layoutKey),
    ),
    [undo, setUndo] = useState(null),
    [data, setData] = useState(() => (openFolder ? repos : repos.map(initial))),
    [drawer, toggle] = useState(innerWidth >= 676),
    [fold, collapse] = useState(() => (session.group === 2 ? [] : [2])),
    [search, find] = useState(false),
    [q, query] = useState(""),
    [sidebarQuery, setSidebarQuery] = useState(""),
    [highlight, setHighlight] = useState(0),
    [showShortcuts, setShowShortcuts] = useState(false),
    [msg, say] = useState(""),
    [filter, setFilter] = useState("All"),
    [width, setWidth] = useState(innerWidth < 920 ? 184 : 208),
    [hint, setHint] = useState(null);
  // IDs come from Rust and can have gaps, so never index the list by ID.
  const byId = Object.fromEntries(data.map((r) => [r.id, r]));
  const { group, layouts } = session;
  const workspace = layouts[group];
  useEffect(() => {
    try {
      localStorage.setItem(layoutKey, JSON.stringify(session));
    } catch {
      // Keep layouts in memory when browser storage is unavailable.
    }
  }, [session]);
  const viewportRef = useRef();
  const [viewport, setViewport] = useState({
    width: innerWidth,
    height: innerHeight,
  });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setViewport({ width, height });
    });
    observer.observe(viewportRef.current);
    return () => observer.disconnect();
  }, []);
  const bounds = geometry(workspace.root, viewport);
  const { panes, handles, minimum } = bounds;
  const limitMessage = `Not enough room to split. Each pane needs ${paneMinimum.width} × ${paneMinimum.height} px.`;
  function fits(next) {
    const size = minimumSize(next.root);
    return size.width <= bounds.width && size.height <= bounds.height;
  }
  const side = workspace.focus,
    tabs = panes.flatMap((p) => p.tabs),
    visible = panes.map((p) => p.active),
    current = panes.find((p) => p.key === side).active,
    active = byId[current],
    layout = workspace.root.axis ?? 0;
  const timer = useRef(),
    area = useRef(),
    source = useRef();
  const preview = hint?.next && geometry(hint.next.root, viewport).panes;
  const destination = preview?.find((p) => p.key === hint.next.focus);
  const sensors = useRelaySensors(),
    [moving, setMoving] = useState(null);
  const sidebarInput = useRef(null);
  const pendingSearch = useRef(false);
  const term = sidebarQuery.trim().toLowerCase();
  const matches = (r, text) =>
    [r.name, r.branch, groups[r.group]].some((value) =>
      value.toLowerCase().includes(text),
    );
  const sidebarGroups = groups.map((_, i) =>
    data.filter((r) => r.group === i && matches(r, term)),
  );
  const rows = sidebarGroups.flatMap((list, i) =>
    !term && fold.includes(i) ? [] : list,
  );
  const highlighted = term ? rows[highlight] : null;
  const results = data
    .filter((r) =>
      filter === "Open"
        ? tabs.includes(r.id)
        : filter === "Changed"
          ? (r.changeCount ?? r.files.length)
          : true,
    )
    .filter((r) => matches(r, q.trim().toLowerCase()));
  function notify(s, previous = null) {
    clearTimeout(timer.current);
    setUndo(previous);
    say(s);
    timer.current = setTimeout(
      () => {
        say("");
        setUndo(null);
      },
      previous ? 6000 : 1700,
    );
  }
  function change(next, destination = group) {
    setSession((prev) => ({
      ...prev,
      group: destination,
      layouts: prev.layouts.map((layout, i) =>
        i === destination ? next : layout,
      ),
    }));
    if (destination !== group) {
      collapse((folded) => folded.filter((i) => i !== destination));
      if (innerWidth < 676) toggle(false);
    }
    if (undo || destination !== group) notify("");
  }
  function focus(key) {
    if (key !== side) change({ ...workspace, focus: key });
  }
  function selectedLayout(id, target) {
    const destination = byId[id].group;
    const saved = layouts[destination];
    return activate(saved, id, destination === group ? target : saved.focus);
  }
  function clearSidebarSearch() {
    setSidebarQuery("");
    setHighlight(0);
    sidebarInput.current?.blur();
  }
  function open(id, target = side) {
    clearSidebarSearch();
    if (fold.includes(byId[id].group))
      collapse(fold.filter((i) => i !== byId[id].group));
    change(selectedLayout(id, target), byId[id].group);
    find(false);
    query("");
    if (innerWidth < 676) toggle(false);
  }
  async function addFolder() {
    setFolderError("");
    try {
      const repo = await openFolder();
      if (!repo) return;
      if (byId[repo.id]) return open(repo.id);
      setData((prev) => [...prev, repo]);
      setSession((prev) => ({
        ...prev,
        positions: { ...prev.positions, [repo.id]: "auto" },
        layouts: [activate(prev.layouts[0], repo.id, prev.layouts[0].focus)],
      }));
      collapse([]);
      clearSidebarSearch();
      find(false);
      query("");
      notify("");
    } catch (error) {
      setFolderError(String(error));
      find(true);
    }
  }
  function beside(id) {
    if (byId[id].group !== group || (layout && visible.includes(id)))
      return open(id);
    const restored = workspace.restore;
    const restoreSplit =
      restored &&
      id !== current &&
      geometry(restored.root).panes.some((p) => p.active === id);
    const next = restoreSplit
      ? activate(restored, id, restored.focus)
      : move(workspace, id, side, "right");
    if (next && !restoreSplit && !fits(next)) {
      notify(limitMessage);
    } else if (next) change(next);
    find(false);
    query("");
  }
  function select(e, id, target = side) {
    e.shiftKey ? beside(id) : open(id, target);
  }
  function close(id) {
    const next = closeTab(workspace, id);
    if (next) return change(next);
    setFilter("All");
    find(true);
  }
  function startSearch() {
    if (sidebarInput.current) {
      sidebarInput.current.focus();
      sidebarInput.current.select();
    } else {
      pendingSearch.current = true;
      toggle(true);
    }
  }
  useEffect(() => {
    if (drawer && pendingSearch.current) {
      pendingSearch.current = false;
      startSearch();
    }
  }, [drawer]);
  useEffect(() => {
    if (highlighted)
      document
        .getElementById("repo-" + highlighted.id)
        ?.scrollIntoView({ block: "nearest" });
  }, [highlighted]);
  useEffect(() => {
    let delay;
    function release() {
      clearTimeout(delay);
      setShowShortcuts(false);
    }
    function keyDown(e) {
      if (e.key !== "Meta" || e.ctrlKey || e.altKey || e.shiftKey) {
        release();
        return;
      }
      if (!e.repeat && !search && !moving && drawer)
        delay = setTimeout(() => setShowShortcuts(true), 300);
    }
    function keyUp(e) {
      if (e.key === "Meta" || !e.metaKey) release();
    }
    document.addEventListener("keydown", keyDown, true);
    document.addEventListener("keyup", keyUp, true);
    window.addEventListener("blur", release);
    return () => {
      release();
      document.removeEventListener("keydown", keyDown, true);
      document.removeEventListener("keyup", keyUp, true);
      window.removeEventListener("blur", release);
    };
  }, [drawer, search, moving]);
  useEffect(() => {
    function key(e) {
      if (search || moving || e.isComposing || e.defaultPrevented) return;
      if (
        e.key === "/" &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.target.closest?.("input, textarea, select, [contenteditable]")
      ) {
        e.preventDefault();
        startSearch();
        return;
      }
      if ((!e.metaKey && !e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (
        openFolder &&
        e.key.toLowerCase() === "o" &&
        !document.querySelector('[role="dialog"]')
      ) {
        e.preventDefault();
        if (!e.repeat) addFolder();
        return;
      }
      if (e.key === "b") {
        e.preventDefault();
        toggle(!drawer);
      }
      if (/^[1-9]$/.test(e.key)) {
        const repo = rows[Number(e.key) - 1];
        if (!repo) return;
        e.preventDefault();
        if (!e.repeat) open(repo.id);
      }
    }
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  useEffect(() => {
    document
      .querySelector(".tab.focused")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current, layout]);
  function plan(e) {
    const a = source.current ?? e.active.data.current,
      o = e.over?.data.current;
    if (!a || !o) return null;
    if (a.kind === "group" || byId[a.id].group !== group) {
      const destination = a.kind === "group" ? a.id : byId[a.id].group;
      return {
        group: true,
        destination,
        next:
          a.kind === "group"
            ? layouts[destination]
            : selectedLayout(a.id, side),
      };
    }
    const point = dragPoint(e),
      rect = e.over.rect;
    const target = panes.find((p) => p.key === o.target);
    if (!target) return null;
    let zone, index;
    if (o.type === "pane") {
      const stripHeight =
        area.current.querySelector(`[data-strip="${o.target}"]`)
          ?.offsetHeight ?? 0;
      zone = zoneAt(point, {
        left: rect.left,
        width: rect.width,
        top: rect.top + stripHeight,
        height: rect.height - stripHeight,
      });
      if (a.id === target.active && a.from !== "tab") return null;
    } else {
      zone = "insert";
      index =
        o.type === "strip"
          ? target.tabs.length
          : target.tabs.indexOf(o.id) +
            Number(point.x >= rect.left + rect.width / 2);
    }
    const next = move(workspace, a.id, o.target, zone, index);
    if (next && !fits(next)) return { blocked: true, zone, target: o.target };
    return next && { zone, target: o.target, index, next };
  }
  function track(e) {
    const next = plan(e);
    setHint((prev) =>
      prev?.blocked === next?.blocked &&
      prev?.zone === next?.zone &&
      prev?.target === next?.target &&
      prev?.index === next?.index &&
      prev?.group === next?.group
        ? prev
        : next,
    );
  }
  function stopDrag() {
    if (source.current?.from === "finder") find(true);
    setMoving(null);
    setHint(null);
  }
  function finish(e) {
    const next = plan(e);
    if (next?.blocked) {
      notify(limitMessage);
      return stopDrag();
    }
    if (!next) return stopDrag();
    if (source.current.from === "finder") query("");
    setMoving(null);
    setHint(null);
    change(next.next, next.destination);
    notify(
      (source.current.from === "tab" ? "Moved " : "Opened ") +
        named(source.current),
      session,
    );
  }
  function named(item) {
    const a = item?.kind ? item : source.current;
    return a?.kind === "group"
      ? groups[a.id] + " workspace"
      : byId[a?.id]?.name;
  }
  const announcements = {
    onDragStart: ({ active }) =>
      "Picked up " +
      named(active.data.current) +
      ". Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.",
    onDragOver: (e) => {
      const drop = plan(e);
      if (drop?.blocked) return limitMessage;
      if (!drop) return "No drop target";
      if (drop.group) return "Open " + named(e.active.data.current);
      const pane = panes.find((p) => p.key === drop.target);
      return hintText[drop.zone] + " · " + byId[pane.active].name;
    },
    onDragEnd: (e) =>
      (plan(e)?.next ? "Dropped " : "Cancelled moving ") +
      named(e.active.data.current),
    onDragCancel: ({ active }) =>
      "Cancelled moving " + named(active.data.current),
  };
  const hintText = {
    insert: "Move to tab bar",
    center: "Open here",
    left: "Open to the left",
    right: "Open to the right",
    top: "Open above",
    bottom: "Open below",
  };
  function strip(ids, target) {
    const insert =
      hint?.zone === "insert" && hint.target === target ? hint.index : -1;
    return (
      <Dnd drop={{ id: "strip:" + target, data: { type: "strip", target } }}>
        {({ ref }) => (
          <div className="strip" data-strip={target} ref={ref}>
            {ids.map((id, index) => (
              <Dnd
                key={id}
                drag={{
                  id: "tab:" + id,
                  data: { kind: "repo", id, from: "tab" },
                }}
                drop={{
                  id: "tab-drop:" + id,
                  data: { type: "tab", id, target },
                }}
              >
                {({ ref, listeners, describedBy, dragging }) => (
                  <div
                    ref={ref}
                    {...listeners}
                    className={
                      "tab " +
                      (visible.includes(id) ? "lit " : "") +
                      (id === current ? "focused " : "") +
                      (index === insert ? "insert-before " : "") +
                      (insert === ids.length && index === insert - 1
                        ? "insert-after "
                        : "") +
                      (dragging ? "lifted" : "")
                    }
                  >
                    <button
                      data-tab={id}
                      aria-describedby={describedBy}
                      onClick={(e) => select(e, id, target)}
                    >
                      <RepoAvatar r={byId[id]} />
                      {byId[id].name}
                    </button>
                    {tabs.length > 1 && (
                      <Tool
                        icon={X}
                        label={"Close " + byId[id].name}
                        onClick={() => close(id)}
                      />
                    )}
                  </div>
                )}
              </Dnd>
            ))}
            <Tool
              label="Open repository"
              icon={Plus}
              onClick={() => {
                focus(target);
                setFilter("All");
                find(true);
              }}
            />
          </div>
        )}
      </Dnd>
    );
  }
  const finder = (
    <button className="lookup" onClick={startSearch}>
      <Search />
      Find repository<kbd>/</kbd>
    </button>
  );
  const sidebar = (
    <aside style={{ "--sidebar": width + "px" }}>
      <div className="brand" data-tauri-drag-region="">
        <Layers />
        <strong>Relay</strong>
        <span className="grow" />
        <Tool
          label="Hide sidebar"
          icon={PanelLeftClose}
          onClick={() => toggle(false)}
        />
      </div>
      <label className="lookup">
        <Search />
        <input
          ref={sidebarInput}
          type="search"
          aria-label="Find repository"
          aria-keyshortcuts="/"
          placeholder="Find repository"
          value={sidebarQuery}
          onChange={(e) => {
            setSidebarQuery(e.target.value);
            setHighlight(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") {
              e.preventDefault();
              clearSidebarSearch();
            } else if (e.key === "Enter" && rows[highlight]) {
              e.preventDefault();
              open(rows[highlight].id);
            } else if (
              term &&
              rows.length &&
              ["ArrowDown", "ArrowUp"].includes(e.key)
            ) {
              e.preventDefault();
              setHighlight(
                (highlight + (e.key === "ArrowDown" ? 1 : -1) + rows.length) %
                  rows.length,
              );
            }
          }}
        />
        {!sidebarQuery && <kbd>/</kbd>}
      </label>
      <nav aria-label="Repositories">
        {term && !rows.length && <p>No matching repositories</p>}
        {groups.map((name, i) => {
          const list = sidebarGroups[i];
          if (!list.length) return null;
          const folded = !term && fold.includes(i);
          return (
            <div key={name} className="group">
              <Dnd drag={{ id: "group:" + i, data: { kind: "group", id: i } }}>
                {({ ref, listeners, describedBy }) => (
                  <button
                    ref={ref}
                    {...listeners}
                    aria-describedby={describedBy}
                    className="groupName"
                    disabled={!!term}
                    aria-current={i === group ? "true" : undefined}
                    title={"Drag to open " + name + " workspace"}
                    aria-expanded={!folded}
                    onClick={() =>
                      collapse(
                        folded ? fold.filter((x) => x !== i) : [...fold, i],
                      )
                    }
                  >
                    {folded ? <ChevronRight /> : <ChevronDown />}
                    {name}
                  </button>
                )}
              </Dnd>
              {!folded &&
                list.map((r) => {
                  const changes = r.changeCount ?? r.files.length;
                  const unknown = r.path && r.changeCount == null;
                  const number = rows.indexOf(r) + 1;
                  const showNumber = showShortcuts && number <= 9;
                  return (
                    <Dnd
                      key={r.id}
                      drag={{
                        id: "row:" + r.id,
                        data: { kind: "repo", id: r.id },
                      }}
                    >
                      {({ ref, listeners, describedBy, dragging }) => (
                        <div
                          ref={ref}
                          {...listeners}
                          className={
                            "repo " +
                            (current === r.id ? "selected " : "") +
                            (dragging ? "lifted" : "")
                          }
                        >
                          <button
                            aria-describedby={describedBy}
                            id={"repo-" + r.id}
                            data-repo={r.id}
                            data-highlighted={highlighted === r || undefined}
                            aria-keyshortcuts={
                              number <= 9 ? "Meta+" + number : undefined
                            }
                            aria-label={
                              r.name +
                              ", " +
                              r.branch +
                              (unknown
                                ? ", status unavailable"
                                : changes
                                  ? ", uncommitted changes"
                                  : ", clean")
                            }
                            aria-current={current === r.id ? "true" : undefined}
                            title={
                              r.name +
                              " · " +
                              r.branch +
                              " · " +
                              (unknown
                                ? "Status unavailable"
                                : changes
                                  ? changes +
                                    (changes === 1
                                      ? " changed file"
                                      : " changed files")
                                  : "Clean")
                            }
                            onClick={(e) => select(e, r.id)}
                          >
                            <RepoAvatar r={r} />
                            <span className="repo-label">
                              <span className="repo-name">{r.name}</span>
                              {changes > 0 && (
                                <i
                                  className="dirty"
                                  title="Uncommitted changes"
                                  aria-hidden="true"
                                />
                              )}
                            </span>
                            <span className="repo-branch">{r.branch}</span>
                          </button>
                          {showNumber && (
                            <kbd className="repo-shortcut" aria-hidden="true">
                              ⌘{number}
                            </kbd>
                          )}
                          {!showNumber && i === group && (
                            <Tool
                              label={"Open " + r.name + " beside"}
                              icon={Columns2}
                              onClick={() => beside(r.id)}
                            />
                          )}
                        </div>
                      )}
                    </Dnd>
                  );
                })}
            </div>
          );
        })}
      </nav>
      <div
        role="separator"
        aria-label="Resize sidebar"
        className="sideGrip"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            setWidth(
              Math.max(
                164,
                Math.min(
                  360,
                  innerWidth * 0.36,
                  e.clientX -
                    e.currentTarget.parentElement.getBoundingClientRect().left,
                ),
              ),
            );
        }}
        onDoubleClick={() => setWidth(innerWidth < 920 ? 184 : 208)}
      />
    </aside>
  );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={underPoint}
      autoScroll={false}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            "Press M to pick up. Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.",
        },
      }}
      onDragStart={(e) => {
        resetKeyPoint();
        source.current = e.active.data.current;
        setMoving(source.current);
        // Close search once a result is picked up so the panes can take the drop.
        if (e.active.data.current?.from === "finder") {
          find(false);
        }
      }}
      onDragMove={track}
      onDragOver={track}
      onDragEnd={finish}
      onDragCancel={stopDrag}
    >
      <div className="study editor">
        <div className={"window " + (layout ? "multi" : "solo")}>
          {drawer && (
            <>
              <div className="shade" onClick={() => toggle(false)} />
              {sidebar}
            </>
          )}
          <main>
            <header
              data-tauri-drag-region=""
              data-sidebar={drawer ? "open" : "closed"}
            >
              {!drawer && (
                <>
                  <Tool
                    label="Show sidebar"
                    icon={PanelLeft}
                    onClick={() => toggle(true)}
                  />
                  <strong>Relay</strong>
                  <ChevronRight />
                </>
              )}
              <span>{groups[active.group]}</span>
              <ChevronRight />
              <strong className="current-repo">
                <RepoAvatar r={active} />
                {active.name}
              </strong>
              <span className="grow" />
              {onExitSample && (
                <button className="exit-sample" onClick={onExitSample}>
                  Exit sample <X />
                </button>
              )}
              {!drawer && !onExitSample && finder}
            </header>
            <div className="pane-viewport" ref={viewportRef}>
              <div
                key={group}
                ref={area}
                style={{ minWidth: minimum.width, minHeight: minimum.height }}
                className={"panes l" + layout + (moving ? " dragging" : "")}
              >
                {panes.map(
                  ({ key, active: id, tabs: ids, style, width, height }) => (
                    <Dnd
                      key={key}
                      drop={{
                        id: "slot:" + key,
                        data: { type: "pane", target: key, anchor: id },
                      }}
                    >
                      {({ ref }) => (
                        <div
                          ref={ref}
                          className={"slot" + (key === side ? " active" : "")}
                          style={style}
                        >
                          {strip(ids, key)}
                          <Pane
                            components={components}
                            r={byId[id]}
                            position={session.positions[id]}
                            autoRight={width >= 560 && width >= height * 1.25}
                            setPosition={(value) =>
                              setSession((prev) => ({
                                ...prev,
                                positions: { ...prev.positions, [id]: value },
                              }))
                            }
                            active={key === side}
                            focus={() => focus(key)}
                            zoomed={!layout}
                            canZoom={!!layout || !!workspace.restore}
                            zoom={() => change(zoom(workspace, key))}
                            update={(changes) =>
                              setData((prev) =>
                                prev.map((r) =>
                                  r.id === id ? { ...r, ...changes } : r,
                                ),
                              )
                            }
                            notify={notify}
                          />
                          {moving?.kind === "repo" &&
                            byId[moving.id].group === group &&
                            (moving.id !== id ||
                              (moving.from === "tab" && ids.length > 1)) && (
                              <div className="drop-guides" aria-hidden="true">
                                {["top", "bottom", "left", "right"].map(
                                  (edge) => {
                                    const next = move(
                                      workspace,
                                      moving.id,
                                      key,
                                      edge,
                                    );
                                    return (
                                      <i
                                        key={edge}
                                        hidden={!next || !fits(next)}
                                      />
                                    );
                                  },
                                )}
                              </div>
                            )}
                        </div>
                      )}
                    </Dnd>
                  ),
                )}
                {handles.map(({ node, style, start, size, min, max }, i) => (
                  <div
                    key={i}
                    className={
                      "resize" + (node.axis === 2 ? " horizontal" : "")
                    }
                    role="separator"
                    aria-label="Resize panes"
                    aria-orientation={
                      node.axis === 1 ? "vertical" : "horizontal"
                    }
                    style={style}
                    onPointerDown={(e) =>
                      e.currentTarget.setPointerCapture(e.pointerId)
                    }
                    onPointerMove={(e) => {
                      if (!e.currentTarget.hasPointerCapture(e.pointerId))
                        return;
                      const b = area.current.getBoundingClientRect();
                      const position =
                        node.axis === 1
                          ? (e.clientX - b.left) / b.width
                          : (e.clientY - b.top) / b.height;
                      const ratio = Math.min(
                        max,
                        Math.max(min, ((100 * position - start) * 100) / size),
                      );
                      change({
                        ...workspace,
                        root: replace(workspace.root, node, { ...node, ratio }),
                      });
                    }}
                    onDoubleClick={() =>
                      change({
                        ...workspace,
                        root: replace(workspace.root, node, {
                          ...node,
                          ratio: 50,
                        }),
                      })
                    }
                  />
                ))}
                {preview &&
                  (hint.zone !== "insert" || preview.length !== panes.length) &&
                  preview.map((p) => {
                    const previous = panes.find((old) => old.key === p.key);
                    const primary = hint.group || p === destination;
                    if (
                      !primary &&
                      previous?.active === p.active &&
                      Object.keys(p.style).every(
                        (k) => p.style[k] === previous.style[k],
                      )
                    )
                      return null;
                    return (
                      <div
                        key={"preview:" + p.key}
                        style={p.style}
                        aria-hidden="true"
                        className={
                          primary
                            ? "dropzone " + (hint.group ? "group" : hint.zone)
                            : "drop-remainder"
                        }
                      >
                        <span>
                          <RepoAvatar r={byId[p.active]} />
                          {byId[p.active].name}
                          {hint.group && p === destination && (
                            <small>{groups[hint.destination]}</small>
                          )}
                          {primary && !hint.group && (
                            <small>{hintText[hint.zone]}</small>
                          )}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          </main>
          <Dialog.Root
            open={search}
            onOpenChange={(v) => {
              setFolderError("");
              find(v);
              query("");
            }}
          >
            <Dialog.Portal>
              <Dialog.Overlay className="cover" />
              <Dialog.Content
                className="finder editor"
                aria-describedby={undefined}
              >
                <Dialog.Title>Open repository</Dialog.Title>
                <input
                  autoFocus
                  placeholder="Search by name, branch or workspace"
                  value={q}
                  onChange={(e) => query(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && results.length)
                      select(e, results[0].id);
                  }}
                />
                <div className="filters" aria-label="Repository filters">
                  {["All", "Open", "Changed"].map((key) => (
                    <button
                      key={key}
                      aria-pressed={filter === key}
                      onClick={() => setFilter(key)}
                    >
                      {key}
                    </button>
                  ))}
                </div>
                {openFolder && (
                  <button className="open-folder" onClick={addFolder}>
                    <Plus />
                    Open folder…
                  </button>
                )}
                {folderError && <p role="alert">{folderError}</p>}
                {results.map((r) => (
                  <Dnd
                    key={r.id}
                    drag={{
                      id: "result:" + r.id,
                      data: { kind: "repo", id: r.id, from: "finder" },
                    }}
                  >
                    {({ ref, listeners, describedBy }) => (
                      <button
                        ref={ref}
                        {...listeners}
                        aria-describedby={describedBy}
                        onClick={(e) => select(e, r.id)}
                      >
                        <RepoAvatar r={r} />
                        {r.name}
                        <span className="grow" />
                        {groups[r.group]}
                      </button>
                    )}
                  </Dnd>
                ))}
                {!results.length && "No matching repositories"}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
          {msg && (
            <div role="status">
              {msg}
              {undo && (
                <button
                  onClick={() => {
                    setSession((prev) => ({
                      ...undo,
                      positions: prev.positions,
                    }));
                    notify("");
                  }}
                >
                  Undo
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {moving && (
          <div className="dragchip editor">
            {moving.kind === "group" ? (
              <>
                <Layers />
                <strong>{groups[moving.id]}</strong>
                <small>
                  {data.filter((r) => r.group === moving.id).length}{" "}
                  repositories
                </small>
              </>
            ) : (
              <>
                <RepoAvatar r={byId[moving.id]} />
                <strong>{byId[moving.id].name}</strong>
                <small>{byId[moving.id].branch}</small>
              </>
            )}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
