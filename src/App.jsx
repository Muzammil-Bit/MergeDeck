import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DndContext, DragOverlay } from "@dnd-kit/core";
import { X } from "lucide-react";
import {
  closePane,
  createWorkspace,
  geometry,
  leaves,
  minimumSize,
  move,
  paneMinimum,
  replace,
  show,
  validWorkspace,
} from "./workspace";
import { Dnd, dragPoint, resetKeyPoint, underPoint, useRelaySensors, zoneAt } from "./dnd";
import DiffPane from "./DiffPane";
import Side from "./Side";
import TopBar from "./TopBar";
import { newRepo, tracking } from "./repo";
import "./app.css";

const storageKey = "relay.session.v2";
const sideLimits = [220, 460];
const clamp = (value, [min, max]) => Math.min(max, Math.max(min, value));

// One of these runs for every repository in the open project, so all of their
// branches and changes stay current and not only the selected one's.
function Live({ client, repo, refresh, update, notify }) {
  const { id, name, tab, seen } = repo;
  useEffect(() => {
    refresh(id);
    return client.watch(
      id,
      () => refresh(id),
      () => notify("Live refresh is unavailable for " + name),
    );
  }, [id]);
  const unborn = repo.status?.unborn;
  useEffect(() => {
    if (tab !== "history" || !seen || unborn) return;
    let active = true;
    client.history(id).then(
      (commits) => active && update(id, { commits, historyError: null }),
      (e) => active && update(id, { historyError: String(e) }),
    );
    return () => {
      active = false;
    };
  }, [id, tab, seen, unborn]);
  return null;
}

function restore(saved, repos, projects) {
  const known = (id) => repos.some((r) => r.id === id);
  const project = projects.find((p) => p.id === saved?.project);
  if (project?.repos.some(known)) return { project: project.id, repo: null };
  if (!project && known(saved?.repo)) return { project: null, repo: saved.repo };
  const first = projects.find((p) => p.repos.some(known));
  return first
    ? { project: first.id, repo: null }
    : { project: null, repo: repos[0].id };
}

function readSession(client) {
  if (client.sample) return null;
  try {
    return JSON.parse(localStorage.getItem(storageKey));
  } catch {
    return null; // Storage may be unavailable in a private window.
  }
}

export default function App({ client, initial, onExitSample }) {
  const [saved] = useState(() => readSession(client));
  const [repos, setRepos] = useState(() => initial.repos.map(newRepo));
  const [projects, setProjects] = useState(initial.projects);
  const [view, setView] = useState(() =>
    restore(saved?.view, initial.repos, initial.projects),
  );
  const [layouts, setLayouts] = useState(() => saved?.layouts ?? {});
  const [width, setWidth] = useState(() =>
    clamp(Number(saved?.width) || 272, sideLimits),
  );
  const [menu, setMenu] = useState(null);
  const [notice, setNotice] = useState(null);
  const [hint, setHint] = useState(null);
  const [moving, setMoving] = useState(null);
  const [showKeys, setShowKeys] = useState(false);
  const [memory] = useState(() => new Map());

  const project = projects.find((p) => p.id === view.project);
  const group = useMemo(
    () =>
      project
        ? project.repos.flatMap((id) => repos.find((r) => r.id === id) ?? [])
        : repos.filter((r) => r.id === view.repo),
    [project, repos, view.repo],
  );
  const ids = group.map((r) => r.id);
  const key = project ? "p" + project.id : "r" + view.repo;
  const layout = validWorkspace(layouts[key], ids)
    ? layouts[key]
    : createWorkspace(ids[0]);
  const visible = leaves(layout.root).map((p) => p.id);
  const current = leaves(layout.root).find((p) => p.key === layout.focus).id;
  const repo = group.find((r) => r.id === current);

  useEffect(() => {
    if (client.sample) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ view, layouts, width }));
    } catch {
      // Keep the session in memory when storage is unavailable.
    }
  }, [view, layouts, width]);

  const notify = useCallback(
    (text, error = false) => setNotice(text ? { text, error } : null),
    [],
  );
  useEffect(() => {
    // Problems stay until they are dismissed.
    if (!notice || notice.error) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const update = useCallback(
    (id, changes) =>
      setRepos((list) =>
        list.map((r) => (r.id === id ? { ...r, ...changes } : r)),
      ),
    [],
  );
  const revisions = useRef(new Map());
  const refresh = useCallback((id) => {
    const rev = (revisions.current.get(id) ?? 0) + 1;
    revisions.current.set(id, rev);
    update(id, { rev });
    // Only the newest answer counts. Until it arrives, the last known state stays visible.
    const latest = () => revisions.current.get(id) === rev;
    return client.status(id).then(
      (status) => latest() && update(id, { status, error: null, seen: rev }),
      (e) => latest() && update(id, { status: null, error: String(e), seen: rev }),
    );
  }, []);
  useEffect(() => {
    const all = () => ids.forEach(refresh);
    window.addEventListener("focus", all);
    return () => window.removeEventListener("focus", all);
  }, [ids.join()]);
  // Repositories outside the open project are read when the menu needs them.
  useEffect(() => {
    if (menu === "project")
      for (const r of repos) if (!ids.includes(r.id)) refresh(r.id);
  }, [menu]);

  // A ref answers at once, so a double click cannot start the same Git command twice.
  const running = useRef(new Set());
  async function write(id, action, next) {
    if (running.current.has(id)) return;
    running.current.add(id);
    update(id, { busy: true, failure: null });
    try {
      await action();
      update(id, next ?? {});
    } catch (e) {
      update(id, { failure: String(e) });
    }
    await refresh(id);
    running.current.delete(id);
    update(id, { busy: false });
  }

  async function sync(targets, action) {
    const failed = [];
    await Promise.all(
      targets.map(async (r) => {
        if (r.syncing || (r.busy && action !== "fetch")) return;
        update(r.id, { syncing: action });
        const { remote } = tracking(r);
        try {
          await client.sync(r.id, action, remote, r.status.branch);
        } catch (e) {
          failed.push(`${r.name}: ${e}`);
        }
        await refresh(r.id);
        update(r.id, { syncing: null });
      }),
    );
    if (failed.length) notify(`Could not ${action} ${failed.join("\n")}`, true);
    else if (notice?.error) notify("");
  }

  // Answers with the repositories that stopped the switch. Then none of them moved.
  async function switchBranches(targets, branch, create) {
    const busy = targets.filter(
      (id) =>
        running.current.has(id) || repos.find((r) => r.id === id).syncing,
    );
    if (busy.length)
      return busy.map((id) => ({ id, reason: "Another Git action is running." }));
    for (const id of targets) {
      running.current.add(id);
      update(id, { busy: true, failure: null });
    }
    let blocked;
    try {
      blocked = await client.switchBranches(targets, branch, create);
    } catch (e) {
      blocked = [{ id: null, reason: String(e) }];
    }
    await Promise.all(targets.map(refresh));
    for (const id of targets) {
      running.current.delete(id);
      update(id, { busy: false });
    }
    return blocked;
  }

  function change(next, at = key) {
    setLayouts((all) => ({ ...all, [at]: next }));
  }
  const showRepo = (id) => change(show(layout, id));
  function open(projectId, id) {
    const target = projects.find((p) => p.id === projectId);
    setView(target ? { project: target.id, repo: null } : { project: null, repo: id });
    if (target && id !== undefined) {
      const at = "p" + target.id;
      const members = target.repos.filter((r) => repos.some((x) => x.id === r));
      const known = validWorkspace(layouts[at], members);
      change(show(known ? layouts[at] : createWorkspace(members[0]), id), at);
    }
  }
  function storeProjects(next) {
    setProjects(next);
    client.saveProjects(next).catch((e) => notify(String(e), true));
  }
  function saveProject(value) {
    const id = value.id ?? Math.max(-1, ...projects.map((p) => p.id)) + 1;
    const next = { ...value, id };
    storeProjects(
      value.id === undefined
        ? [...projects, next]
        : projects.map((p) => (p.id === id ? next : p)),
    );
    setView({ project: id, repo: null });
  }
  function removeProject({ id }) {
    storeProjects(projects.filter((p) => p.id !== id));
    setLayouts(({ ["p" + id]: _, ...rest }) => rest);
    setView({ project: null, repo: current });
  }
  async function addFolder() {
    try {
      const found = await client.open();
      if (!found) return;
      if (!repos.some((r) => r.id === found.id))
        setRepos((list) => [...list, newRepo(found)]);
      if (!project) return setView({ project: null, repo: found.id });
      if (!project.repos.includes(found.id))
        storeProjects(
          projects.map((p) =>
            p === project ? { ...p, repos: [...p.repos, found.id] } : p,
          ),
        );
      change(show(layout, found.id));
    } catch (e) {
      const reason = String(e);
      notify(
        reason.includes("Git rev-parse failed")
          ? "Choose a folder inside an existing Git repository."
          : reason,
        true,
      );
    }
  }

  const viewportRef = useRef(null);
  const [viewport, setViewport] = useState({
    width: innerWidth - width,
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
  const bounds = geometry(layout.root, viewport);
  const limit = `Not enough room to split. Each pane needs ${paneMinimum.width} × ${paneMinimum.height} px.`;
  function fits(next) {
    const size = minimumSize(next.root);
    return size.width <= viewport.width && size.height <= viewport.height;
  }
  function beside(id) {
    if (visible.includes(id)) return showRepo(id);
    const next = ["right", "bottom"]
      .map((zone) => move(layout, id, layout.focus, zone))
      .find(fits);
    if (next) change(next);
    else notify(limit);
  }

  // Attach with the first paint so an early shortcut is never dropped.
  useLayoutEffect(() => {
    function keys(e) {
      if (moving || e.isComposing || e.defaultPrevented) return;
      if ((!e.metaKey && !e.ctrlKey) || e.shiftKey || e.altKey) return;
      const pressed = e.key.toLowerCase();
      const digit = /^[1-9]$/.test(e.key) && ids[e.key - 1];
      let action;
      if (pressed === "o" && !client.sample) action = addFolder;
      else if (pressed === "p" || pressed === "b") {
        const name = pressed === "p" ? "project" : "branch";
        action = () => setMenu(menu === name ? null : name);
      } else if (Number.isInteger(digit))
        action = () => {
          setMenu(null);
          showRepo(digit);
        };
      if (!action) return;
      e.preventDefault();
      if (!e.repeat) action();
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  });
  // Holding Command shows which number opens which repository.
  useEffect(() => {
    let delay;
    function hide() {
      clearTimeout(delay);
      setShowKeys(false);
    }
    function down(e) {
      hide();
      if (e.key === "Meta" && !e.repeat)
        delay = setTimeout(() => setShowKeys(true), 300);
    }
    document.addEventListener("keydown", down, true);
    document.addEventListener("keyup", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("keydown", down, true);
      document.removeEventListener("keyup", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  const sensors = useRelaySensors();
  const nameOf = (id) => repos.find((r) => r.id === id)?.name;
  function plan(e) {
    const id = e.active.data.current?.id;
    const target = e.over?.data.current?.target;
    if (id === undefined || target === undefined) return null;
    const zone = zoneAt(dragPoint(e), e.over.rect);
    const next = move(layout, id, target, zone);
    if (!next) return null;
    return fits(next) ? { zone, target, next } : { blocked: true };
  }
  const zones = {
    center: "Open here",
    left: "Open to the left",
    right: "Open to the right",
    top: "Open above",
    bottom: "Open below",
  };
  const track = (e) => {
    const next = plan(e);
    if (next?.zone !== hint?.zone || next?.target !== hint?.target || next?.blocked !== hint?.blocked)
      setHint(next);
  };
  const stop = () => {
    setMoving(null);
    setHint(null);
  };
  const preview = hint?.next && geometry(hint.next.root, viewport);
  const landing = preview?.panes.find((p) => p.key === hint.next.focus);
  const announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${nameOf(active.data.current.id)}. Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.`,
    onDragOver: (e) => {
      const drop = plan(e);
      return drop?.blocked ? limit : drop ? zones[drop.zone] : "No drop target";
    },
    onDragEnd: (e) =>
      (plan(e)?.next ? "Dropped " : "Cancelled moving ") +
      nameOf(e.active.data.current.id),
    onDragCancel: ({ active }) =>
      "Cancelled moving " + nameOf(active.data.current.id),
  };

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
      }}
      onDragMove={track}
      onDragOver={track}
      onDragEnd={(e) => {
        const drop = plan(e);
        stop();
        if (drop?.next) change(drop.next);
        else if (drop?.blocked) notify(limit);
      }}
      onDragCancel={stop}
    >
      {group.map((r) => (
        <Live key={r.id} {...{ client, repo: r, refresh, update, notify }} />
      ))}
      <div
        className={"app" + (showKeys ? " keys" : "")}
        style={{ "--side": width + "px" }}
      >
        <TopBar
          {...{
            client,
            projects,
            repos,
            project,
            repo,
            group,
            menu,
            setMenu,
            open,
            saveProject,
            removeProject,
            switchBranches,
            sync,
            onExitSample,
          }}
          addFolder={client.sample ? null : addFolder}
          setRemote={(remote) => update(current, { remote })}
        />
        <Side
          {...{ repo, visible, beside, update, write, client, memory }}
          repos={group}
          open={showRepo}
        />
        <div
          className="resize side-edge"
          role="separator"
          aria-label="Resize repository column"
          aria-orientation="vertical"
          aria-valuenow={width}
          aria-valuemin={sideLimits[0]}
          aria-valuemax={sideLimits[1]}
          tabIndex={0}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              setWidth(clamp(e.clientX, sideLimits));
          }}
          onDoubleClick={() => setWidth(272)}
          onKeyDown={(e) => {
            const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
            if (step) setWidth(clamp(width + step, sideLimits));
          }}
        />
        <main className="viewport" ref={viewportRef}>
          <div
            className="panes"
            style={{
              minWidth: bounds.minimum.width,
              minHeight: bounds.minimum.height,
            }}
          >
            {bounds.panes.map(({ key: slot, id, style }) => (
              <Dnd
                key={slot}
                drop={{ id: "slot:" + slot, data: { type: "pane", target: slot } }}
              >
                {({ ref }) => (
                  <div className="slot" data-slot={slot} ref={ref} style={style}>
                    <DiffPane
                      {...{ client, update, write, memory }}
                      repo={group.find((r) => r.id === id)}
                      split={visible.length > 1}
                      active={slot === layout.focus}
                      focus={() =>
                        slot !== layout.focus &&
                        change({ ...layout, focus: slot })
                      }
                      close={() => change(closePane(layout, slot))}
                    />
                  </div>
                )}
              </Dnd>
            ))}
            {bounds.handles.map(
              ({ node, style, start, size, min, max, ratio }, i) => {
                const vertical = node.axis === 1;
                const set = (value) =>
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
                        e.currentTarget.parentElement.getBoundingClientRect();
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
                      const step = { [less]: -4, [more]: 4 }[e.key];
                      if (step) set(ratio + step);
                    }}
                  />
                );
              },
            )}
            {landing && (
              <div className="dropzone" data-zone={hint.zone} style={landing.style}>
                <span>{zones[hint.zone]}</span>
              </div>
            )}
          </div>
        </main>
        {notice && (
          <div className="notice" role={notice.error ? "alert" : "status"}>
            <span>{notice.text}</span>
            <button
              className="icon"
              aria-label="Dismiss"
              onClick={() => setNotice(null)}
            >
              <X />
            </button>
          </div>
        )}
      </div>
      <DragOverlay dropAnimation={null}>
        {moving && <div className="dragchip">{nameOf(moving.id)}</div>}
      </DragOverlay>
    </DndContext>
  );
}
