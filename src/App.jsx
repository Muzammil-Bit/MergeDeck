import { useState, useEffect, useRef } from "react";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { Checkbox } from "@base-ui/react/checkbox";
import { Button } from "@base-ui/react/button";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Columns2,
  Rows2,
  Square,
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
import { Pane } from "./pane";
import {
  Dnd,
  zoneAt,
  dragPoint,
  underPoint,
  resetKeyPoint,
  useRelaySensors,
} from "./dnd";
import { repos, initial, groups } from "./data";
function Tool({ label, icon: Icon, active, onClick }) {
  const props = {
    className: "tool " + (active ? "on" : ""),
    title: label,
    "aria-label": label,
    children: <Icon />,
  };
  return <Button {...props} onClick={onClick} />;
}
const monograms = ["Mo", "Be", "Da", "Sh", "In", "Mk", "Dp", "Do", "Df", "Pl"];
function RepoAvatar({ r }) {
  return (
    <span
      className="repo-avatar"
      aria-hidden="true"
      style={{ "--avatar": r.id === 0 ? "#3669cb" : r.color }}
    >
      {monograms[r.id] ?? r.name.slice(0, 2)}
    </span>
  );
}
function Mark({ r }) {
  return <r.Icon className="mark" />;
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
        {[...new Set([repos[r.id].branch, "main", "develop"])].map((b) => (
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
      <Button disabled={!count} onClick={go}>
        {text}
      </Button>
    </>
  );
}
const components = { Tool, Branch, ViewSwitch, Commit, Include, Mark };
export default function App() {
  const [owners, assign] = useState({ 0: 0, 1: 1, 2: 0, 3: 1 }),
    [data, setData] = useState(() => repos.map(initial)),
    [tabs, setTabs] = useState([0, 1, 2, 3]),
    [pair, setPair] = useState([0, 1]),
    [side, focus] = useState(0),
    [layout, setLayout] = useState(1),
    [drawer, toggle] = useState(innerWidth >= 676),
    [fold, collapse] = useState([2]),
    [search, find] = useState(false),
    [q, query] = useState(""),
    [msg, say] = useState(""),
    [ratio, resize] = useState(50),
    [filter, setFilter] = useState("All"),
    [width, setWidth] = useState(innerWidth < 920 ? 184 : 208),
    [hint, setHint] = useState(null);
  const current = pair[side],
    active = data[current],
    visible = layout ? pair : [current];
  const timer = useRef(),
    area = useRef(),
    last = useRef(1);
  const sensors = useRelaySensors(),
    [moving, setMoving] = useState(null);
  const results = data
    .filter((r) =>
      filter === "Open"
        ? tabs.includes(r.id)
        : filter === "Changed"
          ? r.files.length
          : true,
    )
    .filter((r) =>
      (r.name + " " + r.branch + " " + groups[r.group])
        .toLowerCase()
        .includes(q.toLowerCase()),
    );
  function notify(s) {
    clearTimeout(timer.current);
    say(s);
    timer.current = setTimeout(() => say(""), 1700);
  }
  function arrange(n) {
    if (n) last.current = n;
    setLayout(n);
    resize(50);
  }
  function open(id, target = side, force = false) {
    if (!tabs.includes(id)) setTabs([...tabs, id]);
    if (pair.includes(id) && !force) focus(pair.indexOf(id));
    else {
      setPair(
        pair[1 - target] === id
          ? [pair[1], pair[0]]
          : pair.map((p, i) => (i === target ? id : p)),
      );
      focus(target);
    }
    find(false);
    query("");
    if (innerWidth < 676) toggle(false);
  }
  function beside(id) {
    if (current !== id) open(id, 1 - side, true);
    arrange(last.current);
    find(false);
    query("");
  }
  function select(e, id, target = side) {
    e.shiftKey ? beside(id) : open(id, target);
  }
  useEffect(() => {
    assign((prev) => ({ ...prev, [pair[0]]: 0, [pair[1]]: 1 }));
  }, [pair]);
  function close(id) {
    const next = tabs.filter((t) => t !== id);
    if (!next.length) {
      setFilter("All");
      return find(true);
    }
    setTabs(next);
    if (!pair.includes(id)) return;
    const replacement =
      next.find((t) => !pair.includes(t) && owners[t] === pair.indexOf(id)) ??
      next.find((t) => !pair.includes(t));
    if (replacement !== undefined)
      setPair(pair.map((t) => (t === id ? replacement : t)));
    else {
      setPair([next[0], data.find((r) => r.id !== id && r.id !== next[0]).id]);
      focus(0);
      setLayout(0);
    }
  }
  useEffect(() => {
    if (layout && !tabs.includes(pair[1 - side]))
      setTabs([...tabs, pair[1 - side]]);
  }, [layout, side, tabs, pair]);
  useEffect(() => {
    function key(e) {
      if (!e.metaKey && !e.ctrlKey) return;
      if (e.key === "k") {
        e.preventDefault();
        setFilter("All");
        find(!search);
        query("");
      }
      if (e.key === "b") {
        e.preventDefault();
        toggle(!drawer);
      }
      if (!search && tabs[+e.key - 1] != null) {
        e.preventDefault();
        open(tabs[+e.key - 1]);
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
  function place(v, anchor, zone) {
    const before = zone === "left" || zone === "top";
    setTabs((t) => (t.includes(v) ? t : [...t, v]));
    setPair(before ? [v, anchor] : [anchor, v]);
    focus(before ? 0 : 1);
    arrange(zone === "left" || zone === "right" ? 1 : 2);
    notify("Opened " + data[v].name + " beside " + data[anchor].name);
  }
  function openGroup(g, orientation) {
    const ids = data.filter((r) => r.group === g).map((r) => r.id);
    if (ids.length === 1) return open(ids[0], side, true);
    setTabs((t) => [...t, ...ids.filter((id) => !t.includes(id))]);
    assign((prev) => ({
      ...prev,
      ...Object.fromEntries(ids.map((id, i) => [id, i % 2])),
    }));
    setPair([ids[0], ids[1]]);
    focus(0);
    arrange(orientation);
    notify("Opened " + groups[g] + " workspace");
  }
  // What a drop right now would do, worked out from the dragged item and the target under it.
  function plan(e) {
    const a = e.active.data.current,
      o = e.over?.data.current;
    if (!a || !o) return null;
    if (a.kind === "group") return { group: true };
    if (o.type === "tab") return { tab: o.id, target: o.target };
    if (a.id === o.anchor) return null;
    return { ...o, zone: zoneAt(dragPoint(e), e.over.rect) };
  }
  function track(e) {
    const next = plan(e);
    const show = next?.group
      ? { group: true }
      : next?.zone
        ? { slot: next.slot, zone: next.zone }
        : null;
    if (
      show?.group !== hint?.group ||
      show?.slot !== hint?.slot ||
      show?.zone !== hint?.zone
    )
      setHint(show);
  }
  function dropOnTab(v, id, target) {
    if (layout) {
      assign((prev) => ({ ...prev, [v]: target }));
      if (pair.includes(v) && pair[target] !== v) open(v, target, true);
    }
    if (!tabs.includes(v)) return open(v, target, true);
    const next = tabs.filter((t) => t !== v);
    next.splice(tabs.indexOf(id), 0, v);
    setTabs(next);
  }
  function finish(e) {
    const a = e.active.data.current,
      next = plan(e);
    setMoving(null);
    setHint(null);
    if (!next) return;
    if (next.group) return openGroup(a.id, layout === 2 ? 2 : 1);
    if (!data[a.id]) return;
    if (next.tab != null) return dropOnTab(a.id, next.tab, next.target);
    next.zone === "center"
      ? open(a.id, next.target, true)
      : place(a.id, next.anchor, next.zone);
  }
  const named = (a) =>
    a?.kind === "group" ? groups[a.id] + " workspace" : data[a?.id]?.name;
  const announcements = {
    onDragStart: ({ active }) =>
      "Picked up " +
      named(active.data.current) +
      ". Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.",
    onDragOver: ({ active, over }) =>
      over?.data.current?.type === "pane"
        ? named(active.data.current) +
          " is over " +
          data[over.data.current.anchor].name
        : named(active.data.current) + " is not over a pane",
    onDragEnd: ({ active }) => "Dropped " + named(active.data.current),
    onDragCancel: ({ active }) =>
      "Cancelled moving " + named(active.data.current),
  };
  const hintText = {
    center: "Open here",
    left: "Open to the left",
    right: "Open to the right",
    top: "Open above",
    bottom: "Open below",
  };
  function strip(ids, target = side) {
    return (
      <div className="strip">
        {ids.map((id) => (
          <Dnd
            key={id}
            drag={{ id: "tab:" + id, data: { kind: "repo", id } }}
            drop={{ id: "tab-drop:" + id, data: { type: "tab", id, target } }}
          >
            {({ ref, listeners, describedBy, dragging }) => (
              <div
                ref={ref}
                {...listeners}
                className={
                  "tab " +
                  (visible.includes(id) ? "lit " : "") +
                  (id === current ? "focused " : "") +
                  (dragging ? "lifted" : "")
                }
              >
                <button
                  data-tab={id}
                  aria-describedby={describedBy}
                  onClick={(e) => select(e, id, target)}
                >
                  <RepoAvatar r={data[id]} />
                  {data[id].name}
                </button>
                {tabs.length > 1 && (
                  <Tool
                    icon={X}
                    label={"Close " + data[id].name}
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
    );
  }
  const layoutButtons = (
    <div className="layout">
      {[Square, Columns2, Rows2].map((icon, i) => (
        <Tool
          key={i}
          label={["Single pane", "Side by side", "Stacked"][i]}
          icon={icon}
          active={layout === i}
          onClick={() => arrange(i)}
        />
      ))}
    </div>
  );
  const finder = (
    <button
      className="lookup"
      onClick={() => {
        setFilter("All");
        find(true);
      }}
    >
      <Search />
      Find repository<kbd>⌘ K</kbd>
    </button>
  );
  const sidebar = (
    <aside style={{ "--sidebar": width + "px" }}>
      <div className="brand">
        <Layers />
        <strong>Relay</strong>
        <span className="grow" />
        <Tool
          label="Hide sidebar"
          icon={PanelLeftClose}
          onClick={() => toggle(false)}
        />
      </div>
      {finder}
      <nav aria-label="Repositories">
        {groups.map((name, i) => {
          const list = data.filter((r) => r.group === i);
          if (!list.length) return null;
          const folded = fold.includes(i);
          return (
            <div key={name} className="group">
              <Dnd drag={{ id: "group:" + i, data: { kind: "group", id: i } }}>
                {({ ref, listeners, describedBy }) => (
                  <button
                    ref={ref}
                    {...listeners}
                    aria-describedby={describedBy}
                    className="groupName"
                    title={"Drag to open " + name + " side by side"}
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
                  const changes = r.files.length;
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
                            data-repo={r.id}
                            aria-label={
                              r.name +
                              ", " +
                              r.branch +
                              (changes ? ", uncommitted changes" : ", clean")
                            }
                            aria-current={current === r.id ? "true" : undefined}
                            title={
                              r.name +
                              " · " +
                              r.branch +
                              " · " +
                              (changes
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
                          <Tool
                            label={"Open " + r.name + " beside"}
                            icon={Columns2}
                            onClick={() => beside(r.id)}
                          />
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
        setMoving(e.active.data.current);
        // Close search once a result is picked up so the panes can take the drop.
        if (e.active.data.current?.from === "finder") {
          find(false);
          query("");
        }
      }}
      onDragMove={track}
      onDragOver={track}
      onDragEnd={finish}
      onDragCancel={() => {
        setMoving(null);
        setHint(null);
      }}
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
            <header>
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
              <strong>{active.name}</strong>
              <span className="grow" />
              {!drawer && finder}
              {layoutButtons}
            </header>
            <div ref={area} className={"panes l" + layout}>
              {visible.map((id, i) => {
                const target = layout ? i : side;
                return (
                  <Dnd
                    key={id}
                    drop={{
                      id: "slot:" + i,
                      data: { type: "pane", slot: i, target, anchor: id },
                    }}
                  >
                    {({ ref }) => (
                      <div
                        ref={ref}
                        className={"slot " + (target === side ? "active" : "")}
                        style={{ flex: i ? 100 - ratio : ratio }}
                      >
                        {strip(
                          layout
                            ? tabs.filter(
                                (t, j) =>
                                  t === id ||
                                  (!pair.includes(t) &&
                                    (owners[t] ?? j % 2) === i),
                              )
                            : tabs,
                          target,
                        )}
                        <Pane
                          components={components}
                          r={data[id]}
                          active={target === side}
                          focus={() => focus(target)}
                          zoomed={!layout}
                          zoom={() => arrange(layout ? 0 : last.current)}
                          update={(changes) =>
                            setData((prev) =>
                              prev.map((r) =>
                                r.id === id ? { ...r, ...changes } : r,
                              ),
                            )
                          }
                          notify={notify}
                        />
                        {hint?.slot === i && (
                          <div
                            className={"dropzone " + hint.zone}
                            aria-hidden="true"
                          >
                            <span>{hintText[hint.zone]}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </Dnd>
                );
              })}
              {hint?.group && (
                <div
                  className={"dropzone group l" + (layout === 2 ? 2 : 1)}
                  aria-hidden="true"
                >
                  <i />
                  <i />
                  <span>Open workspace side by side</span>
                </div>
              )}
              {!!layout && (
                <div
                  className="resize"
                  role="separator"
                  style={
                    layout === 1 ? { left: ratio + "%" } : { top: ratio + "%" }
                  }
                  onPointerDown={(e) =>
                    e.currentTarget.setPointerCapture(e.pointerId)
                  }
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const b = area.current.getBoundingClientRect();
                    resize(
                      Math.min(
                        67,
                        Math.max(
                          33,
                          100 *
                            (layout === 1
                              ? (e.clientX - b.left) / b.width
                              : (e.clientY - b.top) / b.height),
                        ),
                      ),
                    );
                  }}
                  onDoubleClick={() => resize(50)}
                />
              )}
            </div>
            <footer>
              <GitBranch />
              {active.branch}
              <span className="grow" />
              Drag to a pane edge or Shift + click to open beside
              <span className="grow" />
              Demo data
            </footer>
          </main>
          <Dialog.Root
            open={search}
            onOpenChange={(v) => {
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
                        <Mark r={r} />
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
          {msg && <div role="status">{msg}</div>}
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
                <RepoAvatar r={data[moving.id]} />
                <strong>{data[moving.id].name}</strong>
                <small>{data[moving.id].branch}</small>
              </>
            )}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
