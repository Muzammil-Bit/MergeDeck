import { type ComponentType, type MouseEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Announcements, type DragEndEvent, type DragMoveEvent, DndContext, DragOverlay } from "@dnd-kit/core";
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
  type Size,
  type Workspace,
} from "./workspace";
import { Dnd, dragPoint, resetKeyPoint, underPoint, useRelaySensors, zoneAt } from "./dnd";
import { discover } from "../data/avatars";
import DiffPane from "../diff/DiffPane";
import Menu, { type OpenedMenu, menuAt } from "../ui/Menu";
import Notice, { type Message } from "../ui/Notice";
import Side, { selection } from "../sidebar/Side";
import { MenuBar, drawsTitleBar } from "../topbar/TitleBar";
import TopBar from "../topbar/TopBar";
import { type Act, createActions } from "./actions";
import { type MenuDescription, commandKey, createCommands, describe, flat, matches } from "./commands";
import { assume, commitPlan, isBusy, nameOf, newRepo, plural, problem, tracking } from "../data/repo";
import { elsewhere } from "../data/together";
import { getSettings, setSettings, useEditorName, useSettings } from "../data/settings";
import { Presence } from "../ui/presence";
import type { Change, Page, Project, Report, Blocked } from "../data/api";
import type {
  Ask,
  Client,
  Draft,
  DragData,
  Drop,
  FormConfig,
  KnownRepo,
  Loaded,
  Log,
  Manage,
  MenuItems,
  Next,
  NextDialog,
  Notify,
  OpenDialog,
  OpenView,
  Perform,
  PickBranch,
  Repo,
  SharedDraft,
  TopMenu,
  Update,
  ViewProps,
  Write,
  Zone,
} from "../types";
import "../styles/app.css";

// Dialogs are never the first thing on screen, so they load after it. React's own way of waiting
// for code can hold a dialog back for 300 ms, so this only opens one once its code is there.
const load = () => import("../dialogs/views");

const storageKey = "relay.session.v2";
const draftsKey = "mergedeck.drafts";
const updateEvery = 4 * 60 * 60 * 1000;
type Limits = [min: number, max: number];
const sideLimits: Limits = [220, 460];

/** What is open: a project, or one repository by itself. */
interface Opened {
  project: number | null;
  repo: number | null;
}
interface Session {
  view: Opened;
  layouts: Record<string, Workspace>;
  /** The projects that show all of their repositories together. */
  together: Record<string, boolean>;
  width: number;
}
/** Messages of commits that nobody made yet. */
interface Drafts {
  /** For all repositories of a project together. */
  shared: Record<string, Draft>;
  repos: Record<number, Draft>;
}
/** Announcements only know what is dragged and what is below it. */
type Dragging = Pick<DragMoveEvent, "active" | "over"> & Partial<DragMoveEvent>;
/** A question Git asked. Several can wait in line. */
interface Question {
  key: number;
  config: FormConfig;
  closing?: boolean;
}
type Edit = (repo: Repo) => Partial<Repo>;

const emptyDraft: SharedDraft = { summary: "", body: "", coauthors: null, signOff: null, skipHooks: false };

const textOf = ({ summary, body, coauthors }: Draft): Draft => ({ summary, body, coauthors });
const written = <K extends string | number>(drafts: [K, Draft][]) =>
  Object.fromEntries(drafts.filter(([, d]) => d.summary || d.body || d.coauthors).map(([key, d]) => [key, textOf(d)]));

const clamp = (value: number, [min, max]: Limits) => Math.min(max, Math.max(min, value));

// Reads the first page again and keeps the older pages if nothing below it changed.
function joinLog(old: Log | null, page: Page, key: string): Log {
  const local = new Set(page.local);
  const fresh: Log = { key, commits: page.commits, local, more: page.more, error: null };
  if (old?.key !== key || old.commits.length <= page.commits.length) return fresh;
  const same = page.commits.every((c, i) => c.hash === old.commits[i].hash);
  return same ? { ...fresh, commits: [...page.commits, ...old.commits.slice(page.commits.length)], more: old.more } : fresh;
}

const queryOf = ({ compare, search, track }: Repo) => ({
  ...(!compare
    ? { tip: "HEAD", without: null }
    : compare.side === "behind"
      ? { tip: compare.ref, without: "HEAD" }
      : { tip: "HEAD", without: compare.ref }),
  only: { search: search.trim() || null, file: track },
});
const keyOf = (repo: Repo) => JSON.stringify(queryOf(repo));

// One of these runs for every repository in the open project, so all of their
// branches and changes stay current and not only the selected one's.
function Live({
  client,
  repo,
  refresh,
  change,
  notify,
}: {
  client: Client;
  repo: Repo;
  refresh: (id: number) => void;
  change: (id: number, edit: Edit) => void;
  notify: Notify;
}) {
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

function restore(saved: Opened | null | undefined, repos: KnownRepo[], projects: Project[]): Opened {
  const known = (id: number | null | undefined) => repos.some((r) => r.id === id);
  const project = projects.find((p) => p.id === saved?.project);
  if (project?.repos.some(known)) return { project: project.id, repo: null };
  if (!project && known(saved?.repo)) return { project: null, repo: saved!.repo };
  const first = projects.find((p) => p.repos.some(known));
  return first
    ? { project: first.id, repo: null }
    : { project: null, repo: repos[0].id };
}

function read<T>(client: Client, key: string): Partial<T> | null {
  if (client.sample) return null;
  try {
    return JSON.parse(localStorage.getItem(key)!);
  } catch {
    return null; // Storage may be unavailable in a private window.
  }
}

export default function App({ client, initial, onExitSample }: { client: Client; initial: Loaded; onExitSample?: () => void }) {
  const settings = useSettings();
  const editor = useEditorName();
  const [saved] = useState(() => read<Session>(client, storageKey));
  const [unfinished] = useState(() => read<Drafts>(client, draftsKey));
  const named = (r: KnownRepo) => newRepo({ ...r, ...(getSettings().names[r.id] && !client.sample && { name: getSettings().names[r.id] }) });
  const [repos, setRepos] = useState(() => initial.repos.map((r) => ({ ...named(r), ...unfinished?.repos?.[r.id] })));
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
  // Kept as state, because a hot update resets variables outside of components while a dialog stays open.
  const [views, setViews] = useState<Awaited<ReturnType<typeof load>>>();
  const dialogs = useCallback(() => load().then(setViews), []);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [notice, setNotice] = useState<Message | null>(null);
  const [hint, setHint] = useState<Drop | null>(null);
  const [moving, setMoving] = useState<DragData | null>(null);
  const [showKeys, setShowKeys] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [memory] = useState(() => new Map<string, unknown>());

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

  useEffect(() => {
    if (client.sample) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ view, layouts, together, width }));
    } catch {
      // Keep the session in memory when storage is unavailable.
    }
  }, [view, layouts, together, width]);
  // A message for an amended commit belongs to that commit, so the one from before it is kept instead.
  const messages: Drafts = { shared: written(Object.entries(drafts)), repos: written(repos.map((r) => [r.id, r.amend?.draft ?? r])) };
  const messageText = JSON.stringify(messages);
  useEffect(() => {
    if (client.sample) return;
    try {
      localStorage.setItem(draftsKey, messageText);
    } catch {
      // Keep them in memory when storage is unavailable.
    }
  }, [messageText]);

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

  // Actions run across several steps, so they always read the newest state from here.
  const live = useRef(repos);
  const store = useCallback((next: Repo[] | ((repos: Repo[]) => Repo[])) => {
    live.current = typeof next === "function" ? next(live.current) : next;
    setRepos(live.current);
  }, []);
  const change = useCallback(
    (id: number, edit: Edit) => store((list) => list.map((r) => (r.id === id ? { ...r, ...edit(r) } : r))),
    [],
  );
  const update = useCallback<Update>((id, changes) => change(id, () => changes), []);
  const repoOf = useCallback((id: number) => live.current.find((r) => r.id === id)!, []);
  const revisions = useRef(new Map<number, number>());
  // While a switch writes its files, reading the repository would only slow it down.
  const quiet = useRef(new Set<number>());
  const refresh = useCallback((id: number): Promise<unknown> => {
    if (quiet.current.has(id)) return Promise.resolve();
    const rev = (revisions.current.get(id) ?? 0) + 1;
    revisions.current.set(id, rev);
    update(id, { rev });
    // Only the newest answer counts. Until it arrives, the last known state stays visible.
    const latest = () => revisions.current.get(id) === rev;
    return client.git("status", { id }).then(
      (status) => latest() && change(id, ({ left }) => ({ ...assume(status, left), error: null, seen: rev })),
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
    (next: NextDialog) => void dialogs().then(() => setDialog((now) => ({ key: performance.now(), swap: !!now, ...next }))),
    [],
  );
  // Avatars can wait until the repositories themselves are on screen.
  useEffect(() => {
    if (client.sample) return;
    const timer = setTimeout(() => discover(client, live.current), 800);
    return () => clearTimeout(timer);
  }, [repos.length]);

  // The form hands back the values of the fields it was given, whatever their names are.
  const ask = useCallback((config: FormConfig): void => {
    if (config.remember && getSettings().silent[config.remember]) {
      const next = (config: Next) => config && ask(config);
      return void Promise.resolve(config.run?.({}, () => {})).then(next, (e) => notify(problem(e).text, true));
    }
    openDialog({ config });
  }, []) as Ask;
  useEffect(() => {
    const timer = setTimeout(dialogs, 500);
    return () => clearTimeout(timer);
  }, []);
  const openView = useCallback<OpenView>((name, ...[props = {}]) => openDialog({ name, props }), []);
  const openMenu = useCallback((event: MouseEvent<HTMLElement>, items: MenuItems) => setContext(menuAt(event, items)), []);

  // A ref answers at once, so a double click cannot start the same Git command twice.
  const running = useRef(new Set<number>());
  const [act] = useState((): Act => {
    // Runs one change to a repository at a time, then reads its state again. Fails like the change.
    const perform: Perform = async (id, work) => {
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
    };
    // The same for actions without a dialog. Answers whether it worked.
    const write: Write = async (id, work, next) => {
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
    };
    // Answers with the repositories that stopped the action. Then none of them moved.
    async function lockAll(targets: number[], switching: string, work: (report: Report) => Promise<Blocked[]>) {
      const busy = targets.filter((id) => running.current.has(id) || (repoOf(id).syncing && repoOf(id).syncing !== "fetch"));
      if (busy.length) return busy.map((id) => ({ id, reason: "Another Git action is running." }));
      for (const id of targets) {
        running.current.add(id);
        quiet.current.add(id);
        update(id, { busy: true, switching, progress: null, failure: null });
      }
      let blocked: Blocked[];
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
      single: (id) => latest.current.single(id),
      clearProblem: () => setNotice((n) => (n?.error ? null : n)),
    });
    // Following folders needs what is defined further down, so that is added there.
    return Object.assign(made, { perform, openView }) as Act;
  });
  // Menus and buttons name the editor they open.
  useEffect(() => {
    if (!client.sample) act.findTools();
  }, []);
  const pickBranch: PickBranch = (mode, commits) => setMenu({ name: "branch", mode, commits });

  const loading = useRef(new Set<number>());
  async function readMore(id: number) {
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
      const { text } = problem(e);
      if (text.includes("inside an existing Git")) openView("create", { path, name: nameOf(path) });
      else notify(text, true);
    }
  }
  const addFolder = () => openView("add");
  const openInside = (inside: Repo, file: string) => addPath(inside.path + "/" + file);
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
      fields: target.missing || target.error ? [] : [{ name: "trash", type: "check", label: "Also move the folder to the Trash", value: false }],
      confirm: "Remove repository",
      danger: true,
      run: async ({ trash = false }) => {
        await client.git("removeRepository", { id: target.id, trash });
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
  act.movedFolder = async (from, to) => {
    const moved = at(from);
    if (moved) await moveTo(moved.id, to);
  };
  act.removedFolder = async (path) => {
    const gone = at(path);
    if (!gone) return;
    await client.git("removeRepository", { id: gone.id, trash: false });
    forget(gone.id);
  };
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
    views,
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
  // New versions of the app
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const findUpdate = async () => {
    const version = await client.findUpdate!();
    setNewVersion(version);
    return version;
  };
  useEffect(() => {
    if (!client.findUpdate) return;
    if (!settings.updates) return void client.forgetUpdate!().then(() => setNewVersion(null));
    // Nobody asked for this, so a problem only goes to the log.
    const look = () => void findUpdate().catch(() => {});
    const soon = setTimeout(look, 10000);
    const timer = setInterval(look, updateEvery);
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [settings.updates]);
  async function checkForUpdate() {
    notify("Looking for updates…");
    try {
      const version = await findUpdate();
      if (version) notify(`Merge Deck ${version} is ready.`, false, { label: "Restart to update", run: restart });
      else notify("Merge Deck is up to date.");
    } catch (e) {
      notify(problem(e).text, true);
    }
  }
  async function installUpdate() {
    if (live.current.some((r) => isBusy(r) || r.switching)) throw "Git is still working. Restart when it is done.";
    setRestarting(true);
    try {
      await client.installUpdate!();
    } finally {
      setRestarting(false);
    }
  }
  function restart() {
    const names = (list: Repo[]) => list.map((r) => r.name).join(", ");
    const undo = live.current.filter((r) => r.undo);
    const amend = live.current.filter((r) => r.amend);
    if (!undo.length && !amend.length) return void installUpdate().catch((e) => notify(problem(e).text, true));
    ask({
      title: "Restart to update?",
      text: [
        undo.length && `The last action can no longer be undone afterwards in ${names(undo)}.`,
        amend.length && `The changed message of the commit you are amending is lost in ${names(amend)}.`,
      ].filter(Boolean).join(" "),
      confirm: "Restart",
      working: "Restarting…",
      run: installUpdate,
    });
  }
  // Git or SSH needs a password, a passphrase or a yes.
  useEffect(
    () =>
      client.on?.("question", ({ key, text, signIn }) => {
        const answer = (value: string | null, user: string | null = null) => client.git("answer", { key, user, value });
        if (signIn) {
          const { place, user, fixed, refused } = signIn;
          const form: FormConfig<{ user: string; password: string }> = {
            title: `Sign in to ${place.replace(/^\w+:\/\/([^/]*).*$/, "$1")}`,
            text: (
              <p className="question">
                {refused ? "The server did not accept your sign-in. Check it and try again." : `Git needs your sign-in for ${place}`}
                {fixed && `\nUser name: ${user}`}
              </p>
            ),
            fields: [
              ...(fixed ? [] : [{ name: "user" as const, label: "User name", value: user ?? "", select: true }]),
              { name: "password", label: "Password or access token", type: "password" },
            ],
            confirm: "Sign in",
            validate: (values) => !values.password || (!fixed && !values.user.trim()),
            run: (values) => answer(values.password, fixed ? user : values.user.trim()),
            dismissed: () => void answer(null),
          };
          return void openQuestion(form);
        }
        const yes = /\(yes\/no/.test(text);
        const secret = /pass(word|phrase)|token|PIN/i.test(text);
        const question: FormConfig<{ value: string }> = {
          title: yes ? "Do you trust this server?" : secret ? "Sign in" : "Git needs an answer",
          text: <p className="question">{text.replace(/\s*\(yes\/no.*$/s, "").replace(/:\s*$/, "")}</p>,
          fields: yes ? [] : [{ name: "value", label: secret ? (/passphrase/i.test(text) ? "Passphrase" : "Password or access token") : "User name", type: secret ? "password" : "text" }],
          confirm: yes ? "Trust and continue" : "Continue",
          run: ({ value }) => answer(yes ? "yes" : value),
          dismissed: () => void answer(null),
        };
        openQuestion(question);
      }),
    [],
  );
  const [questions, setQuestions] = useState<Question[]>([]);
  const openQuestion = useCallback((config: FormConfig) => dialogs().then(() => setQuestions((all) => [...all, { key: performance.now(), config }])), []);
  const dropsTo = useRef<((paths: string[]) => void) | null>(null);
  const latest = useRef({ addPath, single });
  latest.current = { addPath, single };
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
  const bar = JSON.stringify(describe(commands));
  useEffect(() => {
    if (!client.setMenu || drawsTitleBar) return;
    const timer = setTimeout(() => client.setMenu?.(JSON.parse(bar) as MenuDescription[]).catch(() => {}), 150);
    return () => clearTimeout(timer);
  }, [bar]);
  useEffect(() => client.on?.("menu", (id) => runRef.current(id, "menu")), []);

  // Attach with the first paint so an early shortcut is never dropped.
  const blocked = (dialog && !dialog.closing) || questions.some((q) => !q.closing);
  useLayoutEffect(() => {
    function keys(e: KeyboardEvent) {
      if (moving || e.isComposing || e.defaultPrevented || blocked) return;
      const digit = /^[1-9]$/.test(e.key) && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey ? ids[Number(e.key) - 1] : undefined;
      if (digit !== undefined) {
        e.preventDefault();
        setMenu(null);
        showRepo(digit);
        return;
      }
      const item = flat(commands).find((c) => matches(e, c.key));
      if (!item) return;
      // Undo belongs to the text while somebody is typing.
      if (item.id === "undoCommit" && /^(INPUT|TEXTAREA)$/.test((e.target as Element).tagName)) return;
      e.preventDefault();
      if (!e.repeat) run(item.id, "key");
    }
    document.addEventListener("keydown", keys);
    return () => document.removeEventListener("keydown", keys);
  });
  // Holding Command, or Ctrl elsewhere, shows which number opens which repository.
  useEffect(() => {
    let delay: ReturnType<typeof setTimeout>;
    function hide() {
      clearTimeout(delay);
      setShowKeys(false);
    }
    function down(e: KeyboardEvent) {
      hide();
      if (e.key === commandKey && !e.repeat)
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
  const titleOf = (data: DragData) => {
    // Only repositories and commits can be picked up.
    const r = "id" in data ? repos.find((r) => r.id === data.id) : undefined;
    if (data.type !== "commit") return r?.name;
    const { hash, hashes } = data;
    return hashes.length > 1 ? plural(hashes.length, "commit") : r?.log?.commits.find((c) => c.hash === hash)?.title;
  };
  const heldBy = (e: Pick<Dragging, "active">) => e.active.data.current as DragData;
  const under = (e: Dragging) => e.over?.data.current as DragData | undefined;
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
    const zone = zoneAt(dragPoint(e), e.over!.rect);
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
  const zones: Record<Zone, string> = {
    center: "Open here",
    left: "Open to the left",
    right: "Open to the right",
    top: "Open above",
    bottom: "Open below",
  };
  const said: Record<string, string> = { above: "Move above", below: "Move below", onto: "Squash into" };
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
  const landing = target && geometry(target.root, viewport).panes.find((p) => p.key === target.focus);
  const announcements: Announcements = {
    onDragStart: (e) =>
      `Picked up ${titleOf(heldBy(e))}. Use the arrow keys to choose a pane edge, Enter to drop, Escape to cancel.`,
    onDragOver: (e) => {
      const drop = plan(e);
      if (drop?.commit) return said[drop.zone!] + " " + titleOf({ type: "commit", id: current, hash: drop.commit, hashes: [drop.commit] });
      if (drop?.branch) return "Copy to a branch";
      return drop?.blocked ? limit : drop ? zones[drop.zone as Zone] : "No drop target";
    },
    onDragEnd: (e) => (plan(e) && !plan(e)?.blocked ? "Dropped " : "Cancelled moving ") + titleOf(heldBy(e)),
    onDragCancel: (e) => "Cancelled moving " + titleOf(heldBy(e)),
  };
  // A dialog only opens once its code is there. Whoever opens one gives it the props of its own.
  const View = dialog?.name && (views![dialog.name] as ComponentType<ViewProps>);
  const Form = views?.Form;
  const closeDialog = (next?: Next) => {
    // Another dialog may have opened in the meantime. Only close this one.
    if (next && next.title) openDialog({ config: next });
    else setDialog((now) => (now && now.key === dialog?.key ? { ...now, closing: true } : now));
  };
  const presence = dialog ? {
    closing: dialog.closing,
    swap: dialog.swap,
    gone: () => setDialog((now) => (now?.key === dialog.key ? null : now)),
  } : {};
  const opened = dialog?.props && "repo" in dialog.props ? dialog.props.repo : undefined;
  const question: Question | undefined = questions[0];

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
        setMoving(heldBy(e));
      }}
      onDragMove={track}
      onDragOver={track}
      onDragEnd={(e: DragEndEvent) => {
        const drop = plan(e);
        const from = heldBy(e);
        stop();
        if (drop?.next) changeLayout(drop.next);
        else if (drop?.blocked) notify(limit);
        else if (drop && from.type === "commit") dropCommits(from, drop);
      }}
      onDragCancel={stop}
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
                  </div>
                )}
              </Dnd>
            ))}
            {bounds.handles.map(
              ({ node, style, start, size, min, max, ratio }, i) => {
                const vertical = node.axis === 1;
                const set = (value: number) =>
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
                        e.currentTarget.parentElement!.getBoundingClientRect();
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
                      const step = e.key === less ? -4 : e.key === more ? 4 : 0;
                      if (step) set(ratio + step);
                    }}
                  />
                );
              },
            )}
            {landing && hint?.zone && (
              <div className="dropzone" data-zone={hint.zone} style={landing.style}>
                <span>{zones[hint.zone as Zone]}</span>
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
        {dialog?.config && Form && <Form key={dialog.key} config={dialog.config} client={client} close={closeDialog} />}
        {dialog && View && (
          <View
            key={dialog.key}
            {...{ client, act, ask, notify, openMenu, added, commands, manage }}
            perform={act.perform}
            openFolder={addPath}
            {...dialog.props}
            {...(opened && { repo: repos.find((r) => r.id === opened.id) ?? opened })}
            statusOf={(id) => repoOf(id).status}
            close={closeDialog}
          />
        )}
      </Presence>
      {question && Form && (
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
