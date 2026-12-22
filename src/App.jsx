import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DndContext, DragOverlay } from "@dnd-kit/core";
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
import { discover } from "./avatars";
import DiffPane from "./DiffPane";
import Menu, { menuAt } from "./Menu";
import Notice from "./Notice";
import Side, { selection } from "./Side";
import TopBar from "./TopBar";
import { createActions } from "./actions";
import { createCommands, describe, flat, matches } from "./commands";
import { nameOf, newRepo, plural, problem, tracking } from "./repo";
import { getSettings, setSettings, useSettings } from "./settings";
import { Presence } from "./dialogs/presence";
import "./app.css";

// Dialogs are never the first thing on screen, so they load after it. React's own way of waiting
// for code can hold a dialog back for 300 ms, so this only opens one once its code is there.
let views;
const dialogs = async () => (views ??= await import("./dialogs/views"));

const storageKey = "relay.session.v2";
const sideLimits = [220, 460];
const clamp = (value, [min, max]) => Math.min(max, Math.max(min, value));

// Reads the first page again and keeps the older pages if nothing below it changed.
function joinLog(old, page, key) {
  const local = new Set(page.local);
  const fresh = { key, commits: page.commits, local, more: page.more, error: null };
  if (old?.key !== key || old.commits.length <= page.commits.length) return fresh;
  const same = page.commits.every((c, i) => c.hash === old.commits[i].hash);
  return same ? { ...fresh, commits: [...page.commits, ...old.commits.slice(page.commits.length)], more: old.more } : fresh;
}

const queryOf = ({ compare, search, track }) => ({
  ...(!compare
    ? { tip: "HEAD", without: null }
    : compare.side === "behind"
      ? { tip: compare.ref, without: "HEAD" }
      : { tip: "HEAD", without: compare.ref }),
  only: { search: search.trim() || null, file: track },
});
const keyOf = (repo) => JSON.stringify(queryOf(repo));

// One of these runs for every repository in the open project, so all of their
// branches and changes stay current and not only the selected one's.
function Live({ client, repo, refresh, change, notify }) {
  const { id, name, tab, seen, compare } = repo;
  useEffect(() => {
    refresh(id);
    return client.watch(
      id,
      () => refresh(id),
      () => notify("Live refresh is unavailable for " + name),
    );
  }, [id]);
  const unborn = repo.status?.unborn;
  const query = queryOf(repo);
  const key = keyOf(repo);
  useEffect(() => {
    if (tab !== "history" || !seen || unborn !== false) return;
    let active = true;
    client.git("history", { id, ...query, skip: 0 }).then(
      (page) => active && change(id, (r) => ({ log: joinLog(r.log, page, key) })),
      (e) => active && change(id, () => ({ log: { key, commits: [], local: new Set(), error: problem(e).text } })),
    );
    return () => {
      active = false;
    };
  }, [id, tab, seen, unborn, key]);
  useEffect(() => {
    if (tab !== "stash" || !seen) return;
    let active = true;
    client.git("stashes", { id }).then(
      (stashes) => active && change(id, () => ({ stashes })),
      (e) => active && notify(problem(e).text, true),
    );
    return () => {
      active = false;
    };
  }, [id, tab, seen]);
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
  const settings = useSettings();
  const [saved] = useState(() => readSession(client));
  const named = (r) => newRepo({ ...r, ...(getSettings().names[r.id] && !client.sample && { name: getSettings().names[r.id] }) });
  const [repos, setRepos] = useState(() => initial.repos.map(named));
  const [projects, setProjects] = useState(initial.projects);
  const [view, setView] = useState(() => restore(saved?.view, initial.repos, initial.projects));
  const [layouts, setLayouts] = useState(() => saved?.layouts ?? {});
  const [width, setWidth] = useState(() => clamp(Number(saved?.width) || 272, sideLimits));
  const [menu, setMenu] = useState(null);
  const [context, setContext] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [notice, setNotice] = useState(null);
  const [hint, setHint] = useState(null);
  const [moving, setMoving] = useState(null);
  const [showKeys, setShowKeys] = useState(false);
  const [dropping, setDropping] = useState(false);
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
  const layout = validWorkspace(layouts[key], ids) ? layouts[key] : createWorkspace(ids[0]);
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
    (text, error = false, action) => setNotice(text ? { text, error, action } : null),
    [],
  );
  useEffect(() => {
    // Problems stay until they are dismissed.
    if (!notice || notice.error) return;
    const timer = setTimeout(() => setNotice(null), notice.action ? 9000 : 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Actions run across several steps, so they always read the newest state from here.
  const live = useRef(repos);
  const store = useCallback((next) => {
    live.current = typeof next === "function" ? next(live.current) : next;
    setRepos(live.current);
  }, []);
  const change = useCallback(
    (id, edit) => store((list) => list.map((r) => (r.id === id ? { ...r, ...edit(r) } : r))),
    [],
  );
  const update = useCallback((id, changes) => change(id, () => changes), []);
  const repoOf = useCallback((id) => live.current.find((r) => r.id === id), []);
  const revisions = useRef(new Map());
  // While a switch writes its files, reading the repository would only slow it down.
  const quiet = useRef(new Set());
  const refresh = useCallback((id) => {
    if (quiet.current.has(id)) return Promise.resolve();
    const rev = (revisions.current.get(id) ?? 0) + 1;
    revisions.current.set(id, rev);
    update(id, { rev });
    // Only the newest answer counts. Until it arrives, the last known state stays visible.
    const latest = () => revisions.current.get(id) === rev;
    return client.git("status", { id }).then(
      (status) => latest() && update(id, { status, error: null, seen: rev }),
      (e) => latest() && update(id, { status: null, error: problem(e).text, seen: rev }),
    );
  }, []);
  useEffect(() => {
    const all = () => ids.forEach(refresh);
    window.addEventListener("focus", all);
    return () => window.removeEventListener("focus", all);
  }, [ids.join()]);
  // Repositories outside the open project are read when the menu needs them.
  useEffect(() => {
    if (menu?.name === "project") for (const r of repos) if (!ids.includes(r.id)) refresh(r.id);
  }, [menu?.name]);

  const openDialog = useCallback(
    (next) => void dialogs().then(() => setDialog((now) => ({ key: performance.now(), swap: !!now, ...next }))),
    [],
  );
  // Avatars can wait until the repositories themselves are on screen.
  useEffect(() => {
    if (client.sample) return;
    const timer = setTimeout(() => discover(client, live.current), 800);
    return () => clearTimeout(timer);
  }, [repos.length]);

  const ask = useCallback((config) => {
    if (config.remember && getSettings().silent[config.remember]) {
      const next = (config) => config && ask(config);
      return void Promise.resolve(config.run({})).then(next, (e) => notify(problem(e).text, true));
    }
    openDialog({ config });
  }, []);
  useEffect(() => {
    const timer = setTimeout(dialogs, 500);
    return () => clearTimeout(timer);
  }, []);
  const openView = useCallback((name, props = {}) => openDialog({ name, props }), []);
  const openMenu = useCallback((event, items) => setContext(menuAt(event, items)), []);

  // A ref answers at once, so a double click cannot start the same Git command twice.
  const running = useRef(new Set());
  const [act] = useState(() => {
    // Runs one change to a repository at a time, then reads its state again. Fails like the change.
    async function perform(id, work) {
      if (running.current.has(id)) throw "Another Git action is running.";
      running.current.add(id);
      update(id, { busy: true, progress: null });
      try {
        return await work((progress) => update(id, { progress }));
      } finally {
        await refresh(id);
        running.current.delete(id);
        update(id, { busy: false, progress: null });
      }
    }
    // The same for actions without a dialog. Answers whether it worked.
    async function write(id, work, next) {
      if (running.current.has(id)) return false;
      try {
        await perform(id, work);
        if (next) update(id, next);
        return true;
      } catch (e) {
        const { code, text } = problem(e);
        if (code !== "cancelled") notify(text, true);
        return false;
      }
    }
    // Answers with the repositories that stopped the action. Then none of them moved.
    async function lockAll(targets, switching, work) {
      const busy = targets.filter((id) => running.current.has(id) || (repoOf(id).syncing && repoOf(id).syncing !== "fetch"));
      if (busy.length) return busy.map((id) => ({ id, reason: "Another Git action is running." }));
      for (const id of targets) {
        running.current.add(id);
        quiet.current.add(id);
        update(id, { busy: true, switching, progress: null, failure: null });
      }
      let blocked;
      try {
        blocked = await work((text) => {
          const [progress] = /\d+%/.exec(text) ?? [];
          if (progress) for (const id of targets) update(id, { progress });
        });
      } catch (e) {
        blocked = [{ id: null, reason: problem(e).text }];
      }
      for (const id of targets) quiet.current.delete(id);
      await Promise.all(targets.map(refresh));
      for (const id of targets) {
        running.current.delete(id);
        // The branch is another one, so its history starts at the top again.
        change(id, (r) => ({
          busy: false,
          switching: null,
          progress: null,
          ...(!blocked.length && { hash: null, hashes: [], amend: null, ...r.amend?.draft }),
        }));
      }
      return blocked;
    }
    const made = createActions({
      client,
      ask,
      notify,
      update,
      refresh,
      perform,
      write,
      lockAll,
      repoOf,
      openView,
      openSettings: (tab) => openView("settings", { tab }),
      clearProblem: () => setNotice((n) => (n?.error ? null : n)),
    });
    return Object.assign(made, { perform, openView });
  });
  const pickBranch = (mode, commits) => setMenu({ name: "branch", mode, commits });

  const loading = useRef(new Set());
  async function readMore(id) {
    const { log } = repoOf(id);
    // The next page of an older search does not belong to the new one.
    if (!log?.more || log.key !== keyOf(repoOf(id)) || loading.current.has(id)) return;
    loading.current.add(id);
    try {
      const page = await client.git("history", { id, ...queryOf(repoOf(id)), skip: log.commits.length });
      change(id, (r) => (r.log === log ? { log: { ...log, commits: [...log.commits, ...page.commits], more: page.more } } : {}));
    } catch (e) {
      notify(problem(e).text, true);
    }
    loading.current.delete(id);
  }

  function changeLayout(next, at = key) {
    setLayouts((all) => ({ ...all, [at]: next }));
  }
  const showRepo = (id) => changeLayout(show(layout, id));
  function open(projectId, id) {
    const target = projects.find((p) => p.id === projectId);
    setView(target ? { project: target.id, repo: null } : { project: null, repo: id });
    if (target && id !== undefined) {
      const at = "p" + target.id;
      const members = target.repos.filter((r) => repos.some((x) => x.id === r));
      const known = validWorkspace(layouts[at], members);
      changeLayout(show(known ? layouts[at] : createWorkspace(members[0]), id), at);
    }
  }
  // In the open project if it is part of it, else in the first project that has it.
  function openRepo(id) {
    if (ids.includes(id)) showRepo(id);
    else open(projects.find((p) => p.repos.includes(id))?.id ?? null, id);
  }
  function storeProjects(next) {
    setProjects(next);
    client.git("saveProjects", { projects: next }).catch((e) => notify(problem(e).text, true));
  }
  function saveProject(value, stay) {
    const id = value.id ?? Math.max(-1, ...projects.map((p) => p.id)) + 1;
    const next = { ...value, id };
    storeProjects(value.id === undefined ? [...projects, next] : projects.map((p) => (p.id === id ? next : p)));
    if (!stay) setView({ project: id, repo: null });
  }
  function removeProject({ id }) {
    storeProjects(projects.filter((p) => p.id !== id));
    setLayouts(({ ["p" + id]: _, ...rest }) => rest);
    if (view.project === id) setView({ project: null, repo: current });
  }

  // The list of repositories
  async function register(id) {
    const found = (await client.load()).repos.find((r) => r.id === id);
    if (!live.current.some((r) => r.id === id)) store((list) => [...list, named(found)]);
  }
  async function added(id) {
    await register(id);
    if (!project) return setView({ project: null, repo: id });
    if (!project.repos.includes(id))
      storeProjects(projects.map((p) => (p === project ? { ...p, repos: [...p.repos, id] } : p)));
    changeLayout(show(layout, id));
  }
  async function addPath(path) {
    try {
      await added(await client.git("addRepository", { path }));
    } catch (e) {
      const { text } = problem(e);
      if (text.includes("inside an existing Git")) openView("create", { path, name: nameOf(path) });
      else notify(text, true);
    }
  }
  async function addFolder() {
    try {
      const path = await client.pickFolder("Add a repository");
      if (path) await addPath(path);
    } catch (e) {
      notify(problem(e).text, true);
    }
  }
  const openInside = (inside, file) => addPath(inside.path + "/" + file);
  function forget(id) {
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
  function removal(target) {
    return {
      title: `Remove ${target.name}?`,
      text: "Merge Deck forgets this repository. Its files stay where they are.",
      fields: target.missing || target.error ? [] : [{ name: "trash", type: "check", label: "Also move the folder to the Trash", value: false }],
      confirm: "Remove repository",
      danger: true,
      run: async ({ trash = false }) => {
        await client.git("removeRepository", { id: target.id, trash });
        forget(target.id);
      },
    };
  }
  function renaming(target) {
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
  const removeRepo = (target) => ask(removal(target));
  const renameRepo = (target) => ask(renaming(target));
  async function moveTo(id, path) {
    await client.git("relocate", { id, path });
    const found = (await client.load()).repos.find((r) => r.id === id);
    update(id, { path: found.path, missing: false, name: getSettings().names[id] ?? nameOf(found.path) });
    await refresh(id);
  }
  async function relocate(target) {
    try {
      const path = await client.pickFolder("Where is " + target.name + " now?");
      if (path) await moveTo(target.id, path);
    } catch (e) {
      notify(problem(e).text, true);
    }
  }
  // Worktrees that are open here follow when their folder moves or goes.
  const at = (path) => live.current.find((r) => r.path === path);
  act.movedFolder = async (from, to) => at(from) && moveTo(at(from).id, to);
  act.removedFolder = async (path) => {
    const gone = at(path);
    if (!gone) return;
    await client.git("removeRepository", { id: gone.id, trash: false });
    forget(gone.id);
  };
  const repoMenu = (r) => {
    const off = client.sample;
    return [
      { text: "Open in editor", off, run: () => act.openEditor(r) },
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
      project?.repos.includes(r.id) &&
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
  const manage = {
    projects,
    repos,
    project,
    repo,
    group,
    run: (id) => runRef.current(id, "palette"),
    openRepo,
    views,
    open,
    saveProject: (value) => saveProject(value, true),
    removeProject,
    removal,
    renaming,
    moveTo,
    async added(id) {
      await register(id);
      await refresh(id);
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
  const fetchable = useRef([]);
  fetchable.current = group;
  useEffect(() => {
    if (!settings.fetchEvery || client.sample) return;
    const every = settings.fetchEvery * 60;
    const run = () => {
      // Skip what was fetched a moment ago, for example by hand.
      const old = Date.now() / 1000 - every + 30;
      const targets = fetchable.current.filter((r) => tracking(r).remote && (r.status.fetched ?? 0) < old);
      if (targets.length) act.sync(targets, "fetch", { silent: true });
    };
    const soon = setTimeout(run, 20000);
    const timer = setInterval(run, every * 1000);
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [settings.fetchEvery]);
  // Git or SSH needs a password, a passphrase or a yes.
  useEffect(
    () =>
      client.on?.("question", ({ key, text }) => {
        const yes = /\(yes\/no/.test(text);
        const secret = /pass(word|phrase)|token|PIN/i.test(text);
        const answer = (value) => client.git("answer", { key, value });
        openQuestion({
          title: yes ? "Do you trust this server?" : secret ? "Sign in" : "Git needs an answer",
          text: <p className="question">{text.replace(/\s*\(yes\/no.*$/s, "").replace(/:\s*$/, "")}</p>,
          fields: yes ? [] : [{ name: "value", label: secret ? (/passphrase/i.test(text) ? "Passphrase" : "Password or access token") : "User name", type: secret ? "password" : "text" }],
          confirm: yes ? "Trust and continue" : "Continue",
          run: ({ value }) => answer(yes ? "yes" : value),
          dismissed: () => answer(null),
        });
      }),
    [],
  );
  const [questions, setQuestions] = useState([]);
  const openQuestion = useCallback((config) => dialogs().then(() => setQuestions((all) => [...all, { key: performance.now(), config }])), []);
  const latest = useRef({});
  latest.current = { addPath };
  useEffect(() => {
    if (!client.onDropFolders) return;
    const stop = client.onDropFolders((paths) => paths.reduce((done, path) => done.then(() => latest.current.addPath(path)), Promise.resolve()), setDropping);
    return () => stop.then((end) => end());
  }, []);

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
    if (next) changeLayout(next);
    else notify(limit);
  }


  const picked = repo.tab === "changes" ? selection(repo).file : null;
  const commands = createCommands({
    repo,
    group,
    act,
    sample: client.sample,
    openView,
    pickBranch,
    setMenu,
    update,
    addFolder,
    renameRepo,
    removeRepo,
    selected: picked,
    focusFilter() {
      update(current, { tab: "changes" });
      setTimeout(() => document.querySelector("[data-filter]")?.select());
    },
    focusSearch() {
      update(current, { tab: "history", track: null });
      setTimeout(() => document.querySelector("[data-search]")?.select());
    },
    focusSummary() {
      update(current, { tab: "changes" });
      setTimeout(() => document.querySelector("[data-summary]")?.focus());
    },
  });
  // The native menu and the page can both hear a shortcut. The second one is ignored.
  const done = useRef({});
  function run(id, from) {
    const item = flat(commands).find((c) => c.id === id);
    const { current: last } = done;
    if (!item || item.off || (last.id === id && last.from !== from && performance.now() - last.at < 300)) return;
    done.current = { id, from, at: performance.now() };
    item.run();
  }
  const runRef = useRef(run);
  runRef.current = run;
  const bar = JSON.stringify(describe(commands));
  useEffect(() => {
    if (!client.setMenu) return;
    const timer = setTimeout(() => client.setMenu(JSON.parse(bar)).catch(() => {}), 150);
    return () => clearTimeout(timer);
  }, [bar]);
  useEffect(() => client.on?.("menu", (id) => runRef.current(id, "menu")), []);

  // Attach with the first paint so an early shortcut is never dropped.
  const blocked = (dialog && !dialog.closing) || questions.some((q) => !q.closing);
  useLayoutEffect(() => {
    function keys(e) {
      if (moving || e.isComposing || e.defaultPrevented || blocked) return;
      const digit = /^[1-9]$/.test(e.key) && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey ? ids[e.key - 1] : undefined;
      if (digit !== undefined) {
        e.preventDefault();
        setMenu(null);
        showRepo(digit);
        return;
      }
      const item = flat(commands).find((c) => matches(e, c.key));
      if (!item) return;
      // Undo belongs to the text while somebody is typing.
      if (item.id === "undoCommit" && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
      e.preventDefault();
      if (!e.repeat) run(item.id, "key");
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
  const titleOf = ({ type, id, hash, hashes }) => {
    const r = repos.find((r) => r.id === id);
    if (type !== "commit") return r?.name;
    return hashes.length > 1 ? plural(hashes.length, "commit") : r?.log?.commits.find((c) => c.hash === hash)?.title;
  };
  // Commits move within the list or onto the branch button. Repositories move between panes.
  function planCommit(e) {
    const from = e.active.data.current;
    const to = e.over?.data.current;
    if (to?.type === "branches") return { branch: true };
    if (to?.type !== "commit" || from.hashes.includes(to.hash)) return null;
    const { top, height } = e.over.rect;
    const y = (dragPoint(e).y - top) / height;
    return { commit: to.hash, zone: y < 0.25 ? "above" : y > 0.75 ? "below" : "onto" };
  }
  function plan(e) {
    const { type, id } = e.active.data.current ?? {};
    if (type === "commit") return planCommit(e);
    const target = e.over?.data.current?.target;
    if (id === undefined || target === undefined) return null;
    const zone = zoneAt(dragPoint(e), e.over.rect);
    const next = move(layout, id, target, zone);
    if (!next) return null;
    return fits(next) ? { zone, target, next } : { blocked: true };
  }
  function dropCommits({ hashes, id }, drop) {
    const target = repoOf(id);
    const { commits } = target.log;
    const chosen = commits.filter((c) => hashes.includes(c.hash));
    if (drop.branch) return pickBranch("cherryPick", chosen);
    const onto = commits.find((c) => c.hash === drop.commit);
    if (drop.zone === "onto") return act.squash(target, chosen, onto);
    // The commit that ends up right below the moved ones.
    let below = commits.indexOf(onto) + (drop.zone === "below" ? 1 : 0);
    while (hashes.includes(commits[below]?.hash)) below++;
    if (!commits[below] && target.log.more) return notify("Scroll further down before you move a commit there.");
    act.reorder(target, chosen, commits[below]);
  }
  const zones = {
    center: "Open here",
    left: "Open to the left",
    right: "Open to the right",
    top: "Open above",
    bottom: "Open below",
  };
  const said = { above: "Move above", below: "Move below", onto: "Squash into" };
  const track = (e) => {
    const next = plan(e);
    if (["zone", "target", "blocked", "commit", "branch"].some((k) => next?.[k] !== hint?.[k])) setHint(next);
  };
  const stop = () => {
    setMoving(null);
    setHint(null);
  };
  const cursor = moving && (hint?.blocked ? "blocked" : hint?.branch ? "copy" : "move");
  useEffect(() => {
    if (!cursor) return;
    document.documentElement.dataset.drag = cursor;
    return () => delete document.documentElement.dataset.drag;
  }, [cursor]);
  const preview = hint?.next && geometry(hint.next.root, viewport);
  const landing = preview?.panes.find((p) => p.key === hint.next.focus);
  const announcements = {
    onDragStart: ({ active }) =>
      `Picked up ${titleOf(active.data.current)}. Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.`,
    onDragOver: (e) => {
      const drop = plan(e);
      if (drop?.commit) return said[drop.zone] + " " + titleOf({ type: "commit", id: current, hash: drop.commit, hashes: [1] });
      if (drop?.branch) return "Copy to a branch";
      return drop?.blocked ? limit : drop ? zones[drop.zone] : "No drop target";
    },
    onDragEnd: (e) => (plan(e) && !plan(e).blocked ? "Dropped " : "Cancelled moving ") + titleOf(e.active.data.current),
    onDragCancel: ({ active }) => "Cancelled moving " + titleOf(active.data.current),
  };
  const View = dialog?.name && views[dialog.name];
  const Form = views?.Form;
  const closeDialog = (next) => {
    // Another dialog may have opened in the meantime. Only close this one.
    if (next?.title) openDialog({ config: next });
    else setDialog((now) => (now?.key === dialog.key ? { ...now, closing: true } : now));
  };
  const presence = dialog && {
    closing: dialog.closing,
    swap: dialog.swap,
    gone: () => setDialog((now) => (now?.key === dialog.key ? null : now)),
  };
  const question = questions[0];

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
        const from = e.active.data.current;
        stop();
        if (drop?.next) changeLayout(drop.next);
        else if (drop?.blocked) notify(limit);
        else if (drop) dropCommits(from, drop);
      }}
      onDragCancel={stop}
    >
      {group.map((r) => (
        <Live key={r.id} {...{ client, repo: r, refresh, change, notify }} />
      ))}
      <div className={"app" + (showKeys ? " keys" : "")} style={{ "--side": width + "px" }}>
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
            act,
            openMenu,
            repoMenu,
            onExitSample,
          }}
          picking={moving?.type === "commit"}
          addFolder={client.sample ? null : addFolder}
          addRepository={openView}
          openSettings={(tab) => openView("settings", { tab })}
          openWorktree={(repo, branch) => openView("worktrees", { repo, branch })}
          setRemote={(remote) => update(current, { remote })}
        />
        <Side
          {...{ repo, visible, beside, update, act, openMenu, repoMenu, pickBranch, hint, client, memory }}
          readMore={() => readMore(current)}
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
                      {...{ client, act, update, openMenu, relocate, memory }}
                      openInside={client.sample ? null : openInside}
                      repo={group.find((r) => r.id === id)}
                      split={visible.length > 1}
                      active={slot === layout.focus}
                      focus={() =>
                        slot !== layout.focus &&
                        changeLayout({ ...layout, focus: slot })
                      }
                      close={() => changeLayout(closePane(layout, slot))}
                    />
                  </div>
                )}
              </Dnd>
            ))}
            {bounds.handles.map(
              ({ node, style, start, size, min, max, ratio }, i) => {
                const vertical = node.axis === 1;
                const set = (value) =>
                  changeLayout({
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
        {dropping && (
          <div className="dropzone whole">
            <span>Drop folders to add them</span>
          </div>
        )}
        <Notice notice={notice} dismiss={() => setNotice(null)} />
      </div>
      <Menu menu={context} close={() => setContext((m) => m && { ...m, open: false })} />
      <Presence value={presence}>
        {dialog && !View && <Form key={dialog.key} config={dialog.config} client={client} close={closeDialog} />}
        {View && (
          <View
            key={dialog.key}
            {...{ client, act, ask, notify, openMenu, added, commands, manage }}
            perform={act.perform}
            openFolder={addPath}
            {...dialog.props}
            repo={dialog.props.repo && (repos.find((r) => r.id === dialog.props.repo.id) ?? dialog.props.repo)}
            statusOf={(id) => repoOf(id).status}
            close={closeDialog}
          />
        )}
      </Presence>
      {question && (
        <Presence value={{ closing: question.closing, gone: () => setQuestions((all) => all.filter((q) => q.key !== question.key)) }}>
          <Form
            key={question.key}
            config={question.config}
            client={client}
            close={() => setQuestions((all) => all.map((q) => (q.key === question.key ? { ...q, closing: true } : q)))}
          />
        </Presence>
      )}
      <DragOverlay dropAnimation={null}>
        {moving && <div className="dragchip">{titleOf(moving)}</div>}
      </DragOverlay>
    </DndContext>
  );
}
