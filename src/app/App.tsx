import { type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DndContext, DragOverlay } from "@dnd-kit/core";
import {
  closePane,
  createWorkspace,
  geometry,
  leaves,
  minimumSize,
  move,
  paneMinimum,
  show,
  validWorkspace,
  type Size,
  type Workspace,
} from "./workspace";
import { useDialogs } from "./dialogs";
import { useDrag } from "./drag";
import { useHeldKey } from "./held";
import { Live, useReadMore } from "./history";
import { type Limits, clamp } from "./limits";
import Panes from "./Panes";
import { useQuestions } from "./questions";
import { createRunner, useRepositories } from "./repositories";
import { emptyDraft, readDrafts, readSession, restore, useSavedSession, written } from "./session";
import { useUpdates } from "./updates";
import { createActions } from "./actions";
import { createCommands, describe, flat, matches } from "./commands";
import { discover } from "../data/avatars";
import { commitPlan, nameOf, newRepo, pathIn, problem, tracking } from "../data/repo";
import { selection } from "../data/selection";
import { getSettings, setSettings, useEditorName, useSettings } from "../data/settings";
import { elsewhere } from "../data/together";
import { trash } from "../data/platform";
import Shown from "../dialogs/Shown";
import DiffPane from "../diff/DiffPane";
import Side from "../sidebar/Side";
import { MenuBar, drawsTitleBar } from "../topbar/TitleBar";
import TopBar from "../topbar/TopBar";
import Menu, { type OpenedMenu, menuAt } from "../ui/Menu";
import Notice, { type Message } from "../ui/Notice";
import { Presence } from "../ui/presence";
import type { Change, Project } from "../data/api";
import type { Client, FormConfig, KnownRepo, Loaded, Manage, Memory, MenuItems, Next, Notify, PickBranch, Repo, SharedDraft, TopMenu } from "../types";
import "../styles/app.css";

const sideLimits: Limits = [220, 460];

export default function App({ client, initial, onExitSample }: { client: Client; initial: Loaded; onExitSample?: () => void }) {
  const settings = useSettings();
  const editor = useEditorName();
  const [saved] = useState(() => readSession(client));
  const [unfinished] = useState(() => readDrafts(client));
  const named = (r: KnownRepo) => newRepo({ ...r, ...(getSettings().names[r.id] && !client.sample && { name: getSettings().names[r.id] }) });
  const { repos, live, store, change, update, repoOf, refresh, quiet } = useRepositories(client, () =>
    initial.repos.map((r) => ({ ...named(r), ...unfinished?.repos?.[r.id] })),
  );
  const [projects, setProjects] = useState(initial.projects);
  const [view, setView] = useState(() => restore(saved?.view, initial.repos, initial.projects));
  const [layouts, setLayouts] = useState<Record<string, Workspace>>(() => saved?.layouts ?? {});
  const [together, setTogether] = useState<Record<string, boolean>>(() => saved?.together ?? {});
  const [drafts, setDrafts] = useState<Record<string, SharedDraft>>(() =>
    Object.fromEntries(Object.entries(unfinished?.shared ?? {}).map(([key, draft]) => [key, { ...emptyDraft, ...draft }])),
  );
  const [width, setWidth] = useState(() => clamp(Number(saved?.width) || 272, sideLimits));
  const [menu, setMenu] = useState<TopMenu | null>(null);
  const [context, setContext] = useState<OpenedMenu | null>(null);
  const [notice, setNotice] = useState<Message | null>(null);
  const [dropping, setDropping] = useState(false);
  const [memory] = useState<Memory>(() => ({ scroll: new Map(), files: new Map(), choices: new Map() }));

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
  const layout = validWorkspace(layouts[key], ids) ? layouts[key] : createWorkspace(ids[0]);
  const visible = leaves(layout.root).map((p) => p.id);
  const current = leaves(layout.root).find((p) => p.key === layout.focus)!.id;
  const repo = group.find((r) => r.id === current)!;
  const all = !!project && group.length > 1 && !!together[key];
  const draft = drafts[key] ?? emptyDraft;

  useSavedSession(
    client,
    { view, layouts, together, width },
    // A message for an amended commit belongs to that commit, so the one from before it is kept instead.
    { shared: written(Object.entries(drafts)), repos: written(repos.map((r) => [r.id, r.amend?.draft ?? r])) },
  );

  const notify = useCallback<Notify>(
    (text, error = false, action) => setNotice(text ? { text, error, action } : null),
    [],
  );
  useEffect(() => {
    // Problems stay until they are dismissed.
    if (!notice || notice.error) return;
    const timer = setTimeout(() => setNotice(null), notice.action ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const all = () => ids.forEach(refresh);
    window.addEventListener("focus", all);
    return () => window.removeEventListener("focus", all);
  }, [ids.join()]);
  // Repositories outside the open project are read when the menu needs them.
  useEffect(() => {
    if (menu?.name === "project") for (const r of repos) if (!ids.includes(r.id)) refresh(r.id);
  }, [menu?.name]);

  // Avatars can wait until the repositories themselves are on screen.
  useEffect(() => {
    if (client.sample) return;
    const timer = setTimeout(() => discover(client, live.current), 800);
    return () => clearTimeout(timer);
  }, [repos.length]);

  const { dialogs, load, dialog, ask, openView, close: closeDialog, gone } = useDialogs(notify);
  const openMenu = useCallback((event: MouseEvent<HTMLElement>, items: MenuItems) => setContext(menuAt(event, items)), []);

  const [act] = useState(() =>
    createActions({
      client,
      ask,
      notify,
      update,
      refresh,
      ...createRunner({ notify, repoOf, update, change, refresh, quiet }),
      repoOf,
      openView,
      clearProblem: () => setNotice((n) => (n?.error ? null : n)),
      // These need what is defined further down.
      single: (id) => latest.current.single(id),
      movedFolder: (from, to) => latest.current.movedFolder(from, to),
      removedFolder: (path) => latest.current.removedFolder(path),
    }),
  );
  // Menus and buttons name the editor they open.
  useEffect(() => {
    if (!client.sample) act.findTools();
  }, []);
  const pickBranch: PickBranch = (mode, commits) => setMenu({ name: "branch", mode, commits });

  const readMore = useReadMore(client, repoOf, change, notify);

  function changeLayout(next: Workspace, at = key) {
    setLayouts((all) => ({ ...all, [at]: next }));
  }
  const focusRepo = (id: number) => changeLayout(show(layout, id));
  // The view belongs to the window, so another repository opens in the same one.
  const tabOf = (r: Repo) => (r.tab === "stash" ? "changes" : r.tab);
  function showRepo(id: number) {
    if (all)
      // The others would keep reading their history in the background.
      for (const r of group) if (r.id !== id && !visible.includes(r.id) && r.tab !== "changes") update(r.id, { tab: "changes" });
    setTogether((now) => ({ ...now, [key]: false }));
    if (!visible.includes(id)) update(id, { tab: tabOf(repo) });
    focusRepo(id);
  }
  function setAll(on: boolean) {
    if (!on) showRepo(current);
    else if (project) openAll(project.id);
  }
  /** Shows all repositories of a project together, also when another one is open. */
  function openAll(projectId: number) {
    const members = projects.find((p) => p.id === projectId)!.repos.flatMap((id) => repos.find((r) => r.id === id) ?? []);
    if (members.length < 2) return open(projectId);
    const at = "p" + projectId;
    const place = validWorkspace(layouts[at], members.map((r) => r.id)) ? layouts[at] : createWorkspace(members[0].id);
    const focused = leaves(place.root).find((p) => p.key === place.focus)!.id;
    const lead = members.find((r) => r.id === focused)!;
    const tab = tabOf(lead);
    // Once together, they already agree.
    if (!together[at])
      for (const r of members)
        update(r.id, {
          tab,
          filter: lead.filter,
          search: lead.search,
          ...((r.compare || r.track) && { compare: null, track: null, log: null, hash: null, hashes: [] }),
        });
    setView({ project: projectId, repo: null });
    setTogether((now) => ({ ...now, [at]: true }));
    const changed = members.find((r) => r.status?.files.length);
    if (tab === "changes" && !lead.status?.files.length && changed) changeLayout(show(place, changed.id), at);
  }
  function single(id: number) {
    if (all && ids.includes(id)) showRepo(id);
  }
  /** Changes what is on screen: one repository, or all of them. */
  const updateShown: (changes: Partial<Repo>) => void = (changes) => (all ? ids : [current]).forEach((id) => update(id, changes));
  function showTab(tab: Repo["tab"]) {
    if (tab === "stash") single(current);
    if (tab === "stash") update(current, { tab });
    else updateShown({ tab });
  }
  function commitAll(targets?: Repo[], skipHooks?: boolean) {
    const plan = commitPlan(targets ?? group);
    const message = all ? draft : { ...emptyDraft, summary: repo.summary, body: repo.body, coauthors: repo.coauthors, signOff: repo.signOff, skipHooks: repo.skipHooks };
    return act.commitAll({ ...message, skipHooks: skipHooks ?? message.skipHooks }, plan, () => {
      // A repository that failed before still needs the message.
      if (ids.some((id) => repoOf(id).failure)) return;
      if (all) setDrafts((now) => ({ ...now, [key]: emptyDraft }));
      else update(current, { summary: "", body: "", coauthors: null, skipHooks: false });
    });
  }
  function open(projectId: number | null, id?: number) {
    const target = projects.find((p) => p.id === projectId);
    setView(target ? { project: target.id, repo: null } : { project: null, repo: id! });
    if (target && id !== undefined) {
      const at = "p" + target.id;
      setTogether((now) => ({ ...now, [at]: false }));
      const members = target.repos.filter((r) => repos.some((x) => x.id === r));
      const known = validWorkspace(layouts[at], members);
      changeLayout(show(known ? layouts[at] : createWorkspace(members[0]), id), at);
    }
  }
  // In the open project if it is part of it, else in the first project that has it.
  function openRepo(id: number) {
    if (ids.includes(id)) showRepo(id);
    else open(projects.find((p) => p.repos.includes(id))?.id ?? null, id);
  }
  function storeProjects(next: Project[]) {
    setProjects(next);
    client.git("saveProjects", { projects: next }).catch((e) => notify(problem(e).text, true));
  }
  function saveProject(value: Parameters<Manage["saveProject"]>[0], stay?: boolean) {
    const id = value.id ?? Math.max(-1, ...projects.map((p) => p.id)) + 1;
    const next = { ...value, id };
    storeProjects(value.id === undefined ? [...projects, next] : projects.map((p) => (p.id === id ? next : p)));
    if (!stay) setView({ project: id, repo: null });
  }
  function removeProject({ id }: Project) {
    storeProjects(projects.filter((p) => p.id !== id));
    setLayouts(({ ["p" + id]: _, ...rest }) => rest);
    if (view.project === id) setView({ project: null, repo: current });
  }

  // The list of repositories
  async function register(id: number) {
    const found = (await client.load()).repos.find((r) => r.id === id)!;
    if (!live.current.some((r) => r.id === id)) store((list) => [...list, named(found)]);
  }
  async function added(id: number) {
    await register(id);
    if (!project) return setView({ project: null, repo: id });
    if (!project.repos.includes(id))
      storeProjects(projects.map((p) => (p === project ? { ...p, repos: [...p.repos, id] } : p)));
    changeLayout(show(layout, id));
  }
  async function addPath(path: string) {
    try {
      await added(await client.git("addRepository", { path }));
    } catch (e) {
      const { code, text } = problem(e);
      if (code === "plain") openView("create", { path, name: nameOf(path) });
      else notify(text, true);
    }
  }
  const addFolder = () => openView("add");
  const openInside = (inside: Repo, file: string) => addPath(pathIn(inside.path, file));
  function forget(id: number) {
    const rest = live.current.filter((r) => r.id !== id);
    const { [id]: _, ...names } = getSettings().names;
    const { [id]: __, ...avatars } = getSettings().avatars;
    setSettings({ names, avatars });
    const left = projects.map((p) => ({ ...p, repos: p.repos.filter((r) => r !== id) })).filter((p) => p.repos.length);
    if (projects.some((p) => p.repos.includes(id))) storeProjects(left);
    if (!rest.length) return window.location.reload();
    const stays = project && left.some((p) => p.id === project.id);
    if (!stays && (project || view.repo === id)) setView(restore(null, rest, left));
    store(rest);
  }
  function removal(target: Repo): FormConfig<{ trash?: boolean }> {
    return {
      title: `Remove ${target.name}?`,
      text: "Merge Deck forgets this repository. Its files stay where they are.",
      fields: target.missing || target.error ? [] : [{ name: "trash", type: "check", label: `Also move the folder to the ${trash}`, value: false }],
      confirm: "Remove repository",
      danger: true,
      run: async ({ trash: gone = false }) => {
        await client.git("removeRepository", { id: target.id, trash: gone });
        forget(target.id);
      },
    };
  }
  function renaming(target: Repo): FormConfig<{ name: string }> {
    return {
      title: `Rename ${target.name}`,
      text: "Only Merge Deck shows this name. The folder and the remote keep theirs.",
      fields: [{ name: "name", label: "Name", value: target.name, placeholder: nameOf(target.path), select: true }],
      confirm: "Rename",
      run: async ({ name }) => {
        const next = name.trim() || nameOf(target.path);
        const { [target.id]: _, ...names } = getSettings().names;
        setSettings({ names: next === nameOf(target.path) ? names : { ...names, [target.id]: next } });
        update(target.id, { name: next });
      },
    };
  }
  const removeRepo = (target: Repo) => ask(removal(target));
  const renameRepo = (target: Repo) => ask(renaming(target));
  async function moveTo(id: number, path: string) {
    await client.git("relocate", { id, path });
    const found = (await client.load()).repos.find((r) => r.id === id)!;
    update(id, { path: found.path, missing: false, name: getSettings().names[id] ?? nameOf(found.path) });
    await refresh(id);
  }
  async function relocate(target: Repo) {
    try {
      const path = await client.pickFolder?.("Where is " + target.name + " now?");
      if (path) await moveTo(target.id, path);
    } catch (e) {
      notify(problem(e).text, true);
    }
  }
  // Worktrees that are open here follow when their folder moves or goes.
  const at = (path: string) => live.current.find((r) => r.path === path);
  async function movedFolder(from: string, to: string) {
    const moved = at(from);
    if (moved) await moveTo(moved.id, to);
  }
  async function removedFolder(path: string) {
    const gone = at(path);
    if (!gone) return;
    await client.git("removeRepository", { id: gone.id, trash: false });
    forget(gone.id);
  }
  const repoMenu = (r: Repo): MenuItems => {
    const off = client.sample;
    return [
      { text: `Open in ${editor}`, off, run: () => act.openEditor(r) },
      { text: "Open in terminal", off, run: () => act.openTerminal(r) },
      { text: "Show in folder", off, run: () => act.reveal(r) },
      null,
      ids.includes(r.id) && { text: "Open beside", off: visible.includes(r.id), run: () => beside(r.id) },
      { text: "Worktrees…", off: off || !r.status, run: () => openView("worktrees", { repo: r }) },
      { text: "Copy path", run: () => act.copy(r.path, "the path") },
      null,
      { text: "Rename in Merge Deck…", off, run: () => renameRepo(r) },
      { text: "Change avatar…", off: off || !r.status, run: () => openView("config", { repo: r, tab: "avatar" }) },
      { text: "Repository settings…", off: off || !r.status, run: () => openView("config", { repo: r }) },
      !!project?.repos.includes(r.id) &&
        project.repos.length > 1 && {
          text: `Take out of ${project.name}`,
          run: () => {
            storeProjects(projects.map((p) => (p === project ? { ...p, repos: p.repos.filter((x) => x !== r.id) } : p)));
          },
        },
      { text: "Remove repository…", off, danger: true, run: () => removeRepo(r) },
    ];
  };

  // What the settings need to manage everything without changing what is open.
  const manage: Manage = {
    projects,
    repos,
    project,
    repo,
    group,
    run: (id) => runRef.current(id, "palette"),
    openRepo,
    dialogs,
    open,
    saveProject,
    removeProject,
    removal,
    renaming,
    moveTo,
    async added(id: number) {
      await register(id);
      await refresh(id);
    },
    takeDrops(handler) {
      dropsTo.current = handler;
      return () => {
        dropsTo.current = null;
      };
    },
    refreshAll: () => repos.forEach((r) => !ids.includes(r.id) && refresh(r.id)),
  };

  const zoomed = useRef(1);
  useEffect(() => {
    if (zoomed.current === settings.zoom) return;
    zoomed.current = settings.zoom;
    client.zoom?.(settings.zoom).catch(() => {});
  }, [settings.zoom]);

  // Background work
  const fetchable = useRef<Repo[]>([]);
  fetchable.current = group;
  useEffect(() => {
    if (!settings.fetchEvery || client.sample) return;
    const every = settings.fetchEvery * 60;
    const run = () => {
      // Skip what was fetched a moment ago, for example by hand.
      const old = Date.now() / 1000 - every + 30;
      const targets = fetchable.current.filter((r) => tracking(r).remote && (r.status?.fetched ?? 0) < old);
      if (targets.length) act.sync(targets, "fetch", { silent: true });
    };
    const soon = setTimeout(run, 20000);
    const timer = setInterval(run, every * 1000);
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [settings.fetchEvery]);
  const updates = useUpdates(client, settings.updates, () => live.current, notify, ask);
  const { newVersion, restarting, restart, checkForUpdate } = updates;
  const { question, asking, ...questions } = useQuestions(client, load);
  const dropsTo = useRef<((paths: string[]) => void) | null>(null);
  const latest = useRef({ addPath, single, movedFolder, removedFolder });
  latest.current = { addPath, single, movedFolder, removedFolder };
  useEffect(() => {
    if (!client.onDropFolders) return;
    const stop = client.onDropFolders((paths) => {
      if (dropsTo.current) return dropsTo.current(paths);
      void paths.reduce<Promise<void>>((done, path) => done.then(() => latest.current.addPath(path)), Promise.resolve());
    }, setDropping);
    return () => void stop.then((end) => end());
  }, []);

  const viewportRef = useRef<HTMLElement>(null);
  const [viewport, setViewport] = useState<Size>({
    width: innerWidth - width,
    height: innerHeight,
  });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setViewport({ width, height });
    });
    observer.observe(viewportRef.current!);
    return () => observer.disconnect();
  }, []);
  const bounds = geometry(layout.root, viewport);
  const limit = `Not enough room to split. Each pane needs ${paneMinimum.width} × ${paneMinimum.height} px.`;
  function fits(next: Workspace) {
    const size = minimumSize(next.root);
    return size.width <= viewport.width && size.height <= viewport.height;
  }
  function beside(id: number) {
    if (visible.includes(id)) return focusRepo(id);
    const next = (["right", "bottom"] as const)
      .flatMap((zone) => move(layout, id, layout.focus, zone) ?? [])
      .find(fits);
    if (!next) return notify(limit);
    update(id, { tab: tabOf(repo) });
    changeLayout(next);
  }

  const { context: dragging, hint, moving, title, landing } = useDrag({
    ...{ repos, current, layout, viewport, limit, fits, act, repoOf, notify, pickBranch, changeLayout },
  });

  const picked: Change | null | undefined = repo.tab === "changes" ? selection(repo).file : null;
  // The field may only be there once its tab is open.
  const focusField = (field: string) =>
    setTimeout(() => {
      const input = document.querySelector<HTMLInputElement>(field);
      input?.focus();
      input?.select();
    });
  const commands = createCommands({
    repo,
    group,
    all,
    setAll,
    showTab,
    commitAll: () => commitAll(),
    wordless: !(all ? draft : repo).summary.trim(),
    act,
    sample: client.sample,
    newVersion,
    updateApp: newVersion ? restart : checkForUpdate,
    openView,
    pickBranch,
    setMenu,
    update,
    addFolder,
    renameRepo,
    removeRepo,
    selected: picked,
    focusFilter() {
      showTab("changes");
      focusField("[data-filter]");
    },
    focusSearch() {
      updateShown({ tab: "history", track: null });
      focusField("[data-search]");
    },
    focusSummary() {
      showTab("changes");
      setTimeout(() => document.querySelector<HTMLElement>("[data-summary]")?.focus());
    },
  });
  // The native menu and the page can both hear a shortcut. The second one is ignored.
  const done = useRef<{ id: string; from: string; at: number } | null>(null);
  function run(id: string, from: string) {
    const item = flat(commands).find((c) => c.id === id);
    const { current: last } = done;
    if (!item || item.off || (last && last.id === id && last.from !== from && performance.now() - last.at < 300)) return;
    done.current = { id, from, at: performance.now() };
    item.run();
  }
  const runRef = useRef(run);
  runRef.current = run;
  const menus = describe(commands);
  const bar = JSON.stringify(menus);
  useEffect(() => {
    if (!client.setMenu || drawsTitleBar) return;
    const timer = setTimeout(() => client.setMenu?.(menus).catch(() => {}), 150);
    return () => clearTimeout(timer);
  }, [bar]);
  useEffect(() => client.on?.("menu", (id) => runRef.current(id, "menu")), []);

  // Attach with the first paint so an early shortcut is never dropped.
  const blocked = (dialog && !dialog.closing) || asking;
  useLayoutEffect(() => {
    function keys(e: KeyboardEvent) {
      if (moving || e.isComposing || e.defaultPrevented || blocked) return;
      // Option changes the digit on a Mac. On other systems, AltGr writes characters and says Ctrl and Alt are down.
      const place = (e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && !e.getModifierState("AltGraph") ? /^Digit([1-9])$/.exec(e.code)?.[1] : undefined;
      const digit = place === undefined ? undefined : ids[Number(place) - 1];
      if (digit !== undefined) {
        e.preventDefault();
        setMenu(null);
        showRepo(digit);
        return;
      }
      const item = flat(commands).find((c) => matches(e, c.key));
      if (!item) return;
      // Undo belongs to the text while somebody is typing.
      if (item.id === "undoCommit" && e.target instanceof Element && e.target.matches("input, textarea")) return;
      e.preventDefault();
      if (!e.repeat) run(item.id, "key");
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  });
  const showKeys = useHeldKey();

  return (
    <DndContext
      {...dragging}
    >
      {group.map((r) => (
        <Live key={r.id} {...{ client, repo: r, refresh, change, notify }} />
      ))}
      <div className={"app" + (showKeys ? " keys" : "")} style={{ "--side": width + "px" }}>
        <MenuBar menus={commands} run={(id) => run(id, "menu")} disabled={!!blocked} />
        <TopBar
          {...{
            client,
            projects,
            repos,
            project,
            repo,
            group,
            all,
            menu,
            setMenu,
            open,
            openAll,
            act,
            openMenu,
            repoMenu,
            onExitSample,
            newVersion,
            restarting,
          }}
          onRestart={restart}
          picking={moving?.type === "commit"}
          addFolder={client.sample ? null : addFolder}
          addRepository={openView}
          editProject={(project) => openView("project", { project })}
          openSettings={(tab) => openView("settings", { tab })}
          openWorktree={(repo, branch) => openView("worktrees", { repo, branch })}
          setRemote={(remote) => update(current, { remote })}
        />
        <Side
          {...{ repo, visible, beside, update, act, openMenu, repoMenu, pickBranch, hint, client, memory }}
          {...{ all, setAll, showTab, draft, commitAll, updateShown, readMore }}
          setDraft={(changes) => setDrafts((now) => ({ ...now, [key]: { ...(now[key] ?? emptyDraft), ...changes } }))}
          repos={group}
          open={showRepo}
          focus={focusRepo}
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
            const step = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
            if (step) setWidth(clamp(width + step, sideLimits));
          }}
        />
        <Panes viewport={viewportRef} {...{ layout, bounds, landing }} change={changeLayout}>
          {(slot, id) => (
            <DiffPane
              {...{ client, act, update, openMenu, relocate, memory }}
              openInside={client.sample ? null : openInside}
              repo={group.find((r) => r.id === id)!}
              split={visible.length > 1}
              all={all}
              group={group}
              beside={beside}
              others={(commit) => elsewhere(group, repos.find((r) => r.id === id)!, commit)}
              jump={({ repo: r, commit }) => {
                update(r.id, { tab: "history", hash: commit.hash, hashes: [commit.hash] });
                focusRepo(r.id);
              }}
              active={slot === layout.focus}
              focus={() =>
                slot !== layout.focus &&
                changeLayout({ ...layout, focus: slot })
              }
              close={() => changeLayout(closePane(layout, slot)!)}
            />
          )}
        </Panes>
        {dropping && (
          <div className="dropzone whole">
            <span>Drop folders to add them</span>
          </div>
        )}
        <Notice notice={notice} dismiss={() => setNotice(null)} />
      </div>
      <Menu menu={context} close={() => setContext((m) => m && { ...m, open: false })} />
      {dialog && dialogs && (
        <Presence value={{ closing: dialog.closing, swap: dialog.swap, gone: () => gone(dialog.key) }}>
          {dialog.config ? (
            <dialogs.Form key={dialog.key} config={dialog.config} client={client} close={(next) => closeDialog(dialog.key, next)} />
          ) : (
            <Shown
              key={dialog.key}
              views={dialogs.views}
              view={dialog}
              given={{
                client,
                act,
                ask,
                notify,
                openMenu,
                added,
                commands,
                manage,
                updates,
                openFolder: addPath,
                statusOf: (id: number) => repoOf(id).status,
                close: (next?: Next) => closeDialog(dialog.key, next),
              }}
              fresh={(opened) => repos.find((r) => r.id === opened.id) ?? opened}
            />
          )}
        </Presence>
      )}
      {question && dialogs && (
        <Presence value={{ closing: question.closing, gone: () => questions.gone(question.key) }}>
          <dialogs.Form key={question.key} config={question.config} client={client} close={() => questions.close(question.key)} />
        </Presence>
      )}
      <DragOverlay dropAnimation={null}>
        {moving && <div className="dragchip">{title}</div>}
      </DragOverlay>
    </DndContext>
  );
}
