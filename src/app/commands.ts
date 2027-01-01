import { commitPlan, hostOf, isBusy, syncPlan, tracking, webAddress } from "../data/repo";
import { mac } from "../data/platform";
import { editorName, getSettings, setSettings } from "../data/settings";
import type { Change } from "../data/api";
import type { Act, OpenView, PickBranch, Repo, TopMenu, Update } from "../types";

/** The key that starts most shortcuts, as the browser names it. */
export const commandKey = mac ? "Meta" : "Control";

export interface Command {
  id: string;
  text: string;
  key: string | null;
  run: () => unknown;
  off?: boolean;
  checked?: boolean;
  /** More words that find it in the palette. */
  also?: string;
  /** What the palette calls it, when `text` needs the menu around it. */
  full?: string;
}
/** Something the system does by itself. */
interface Role {
  role: string;
}
/** Null draws a line. */
export interface CommandMenu {
  text: string;
  items: (Command | Role | null)[];
}
/** What the native menu gets to see. */
export interface MenuDescription {
  text: string;
  items: (Omit<Command, "run" | "also" | "full"> | Role)[];
}

interface App {
  repo: Repo;
  group: Repo[];
  /** All repositories are shown together. */
  all: boolean;
  setAll: (all: boolean) => void;
  showTab: (tab: Repo["tab"]) => void;
  commitAll: () => unknown;
  /** The message for all repositories is still empty. */
  wordless: boolean;
  act: Act;
  sample: boolean | undefined;
  /** The version of the app that is downloaded and waits for a restart. */
  newVersion: string | null;
  updateApp: () => unknown;
  openView: OpenView;
  pickBranch: PickBranch;
  setMenu: (next: (menu: TopMenu | null) => TopMenu | null) => void;
  update: Update;
  selected: Change | null | undefined;
  addFolder: () => void;
  renameRepo: (repo: Repo) => void;
  removeRepo: (repo: Repo) => void;
  focusFilter: () => void;
  focusSearch: () => void;
  focusSummary: () => void;
}

// These change one repository. With all of them on screen, it would be a guess which one is meant.
const single = new Set(
  "force discardAll undoLast stashAll newBranch renameBranch deleteBranch update compare merge squash rebase amend emptyCommit undoCommit discardFile".split(" "),
);

const roles = (...names: (string | null)[]) => names.map((role) => (role ? { role } : null));

/** Goes to the search field above the list that is open. */
export const listKey = "CmdOrCtrl+L";
/** Shortcuts that are also written next to buttons. */
export const keys = { editor: "CmdOrCtrl+Shift+A", folder: "CmdOrCtrl+Shift+F", terminal: "Ctrl+`", web: "CmdOrCtrl+Shift+G", pulls: "CmdOrCtrl+Alt+R", stashes: "CmdOrCtrl+3", project: "CmdOrCtrl+T", stash: "CmdOrCtrl+Shift+S" };
/** Opens one of the first nine repositories. */
export const repoKey = (place: number | string) => "CmdOrCtrl+Alt+" + place;

// One list of everything the app can do. The menu bar, the shortcuts and the help all read it,
// so they always agree. `key` is written the way native menus want it.
export function createCommands(app: App): CommandMenu[] {
  const { repo, group, all, act, sample, openView, pickBranch, setMenu, update, selected, showTab } = app;
  const { status } = repo;
  const t = tracking(repo);
  const locked = isBusy(repo) || !status;
  const busy = locked || !!status?.operation;
  const branch = !!status && !status.detached && !status.unborn;
  const files = status?.files ?? [];
  const settings = getSettings();
  const editor = editorName("Editor");
  const command = (id: string, text: string, key: string | null, run: () => unknown, off: boolean | undefined = false, checked?: boolean): Command => ({ id, text, key, run, off: off || (all && single.has(id)), checked });
  const real = (item: Command): Command => ({ ...item, off: item.off || sample });
  // Only used while there is a branch.
  const own = { name: status?.branch ?? "", upstream: status?.upstream ?? undefined };
  const plan = syncPlan(group);
  const together = commitPlan(group);
  const several = group.length > 1;
  const rewritten = !all && t.rewritten;
  const blocked = !several || !together.targets.length || (!all && !!repo.amend) || app.wordless || together.targets.some(isBusy);
  const zoom = (factor: number) => setSettings({ zoom: Math.min(2, Math.max(0.6, Math.round(factor * 10) / 10)) });
  const line = null;
  const updateApp = real(command("updateApp", app.newVersion ? "Restart to Update" : "Check for Updates…", null, app.updateApp));
  return [
    mac && {
      text: "Merge Deck",
      items: [
        { role: "about" },
        updateApp,
        line,
        command("settings", "Settings…", "CmdOrCtrl+,", () => openView("settings")),
        line,
        ...roles("services", null, "hide", "hideOthers", "showAll", null, "quit"),
      ],
    },
    {
      text: "File",
      items: [
        command("newProject", "New Project…", null, () => openView("project")),
        line,
        real(command("create", "New Repository…", "CmdOrCtrl+N", () => openView("create"))),
        real(command("add", "Add Repository…", "CmdOrCtrl+O", app.addFolder)),
        real(command("clone", "Clone Repository…", "CmdOrCtrl+Shift+O", () => openView("clone"))),
        line,
        !mac && command("settings", "Settings…", "CmdOrCtrl+,", () => openView("settings")),
        mac ? { role: "close" } : { role: "quit" },
      ].filter((item) => item !== false),
    },
    {
      text: "Edit",
      items: [
        ...roles("undo", "redo", null, "cut", "copy", "paste", "selectAll", null),
        command("find", "Find in Diff…", "CmdOrCtrl+F", () => update(repo.id, { finding: "" })),
        command("list", repo.tab === "history" ? "Search Commits" : "Search Files", listKey, repo.tab === "history" ? app.focusSearch : app.focusFilter),
        command("filter", "Filter Files…", "CmdOrCtrl+Alt+F", app.focusFilter),
        command("search", "Find a Commit…", "CmdOrCtrl+Alt+G", app.focusSearch, status?.unborn),
      ],
    },
    {
      text: "View",
      items: [
        command("changes", "Changes", "CmdOrCtrl+1", () => showTab("changes")),
        command("history", "History", "CmdOrCtrl+2", () => showTab("history")),
        command("stashes", "Stashes", keys.stashes, () => showTab("stash"), !status?.stashes),
        command("allRepositories", "All Repositories", "CmdOrCtrl+Alt+0", () => app.setAll(!all), !several, all),
        line,
        command("palette", "Find an Action…", "CmdOrCtrl+K", () => openView("palette")),
        command("project", "Projects and Repositories…", keys.project, () => setMenu((m) => (m?.name === "project" ? null : { name: "project" }))),
        command("branches", "Branches…", "CmdOrCtrl+B", () => setMenu((m) => (m?.name === "branch" ? null : { name: "branch" }))),
        command("summary", "Go to Summary", "CmdOrCtrl+G", app.focusSummary),
        line,
        command("split", "Side by Side", "CmdOrCtrl+Alt+S", () => setSettings({ split: !settings.split }), false, settings.split),
        command("quiet", "Hide Whitespace Changes", "CmdOrCtrl+Alt+W", () => setSettings({ quiet: !settings.quiet }), false, settings.quiet),
        line,
        command("actual", "Actual Size", "CmdOrCtrl+0", () => zoom(1)),
        command("larger", "Zoom In", "CmdOrCtrl+=", () => zoom(settings.zoom + 0.1)),
        command("smaller", "Zoom Out", "CmdOrCtrl+-", () => zoom(settings.zoom - 0.1)),
        line,
        mac && { role: "fullscreen" },
      ].filter((item) => item !== false),
    },
    {
      text: "Repository",
      items: [
        command("push", rewritten ? "Force Push…" : t.published || !t.canSync ? "Push" : "Publish Branch", "CmdOrCtrl+P", () => (all ? act.syncAll(group, "push") : rewritten ? act.force(repo) : act.sync([repo], t.published ? "push" : "publish")), all ? !plan.push.length : locked || !t.canSync),
        command("pull", "Pull", "CmdOrCtrl+Shift+P", () => (all ? act.syncAll(group, "pull") : act.sync([repo], "pull")), all ? !plan.pull.length : locked || !t.canSync),
        command("fetch", group.length > 1 ? "Fetch All" : "Fetch", "CmdOrCtrl+Shift+T", () => act.sync(group, "fetch"), !group.some((r) => tracking(r).remote)),
        command("pushAll", "Push All", "CmdOrCtrl+Alt+P", () => act.syncAll(group, "push"), !several || !plan.push.length),
        command("pullAll", "Pull All", "CmdOrCtrl+Alt+L", () => act.syncAll(group, "pull"), !several || !plan.pull.length),
        command("force", "Force Push…", null, () => act.force(repo), locked || !t.published),
        line,
        command("discardAll", settings.silent.discard ? "Discard All Changes" : "Discard All Changes…", "CmdOrCtrl+Shift+Backspace", () => act.discard(repo, files), locked || !files.length),
        command("undoLast", "Undo Last Action", null, () => repo.undo?.(), locked || !repo.undo),
        real(command("stashAll", "Stash All Changes…", keys.stash, () => act.stash(repo), busy || !files.length || status?.unborn)),
        line,
        real(command("web", "View on the Web", keys.web, () => act.browse(repo, branch && t.published ? { branch: status.branch } : {}), !webAddress(repo))),
        real(command("terminal", "Open in Terminal", keys.terminal, () => act.openTerminal(repo))),
        real(command("folder", mac ? "Show in Finder" : "Show in Folder", keys.folder, () => act.reveal(repo))),
        real({ ...command("editor", `Open in ${editor}`, keys.editor, () => act.openEditor(repo)), also: "editor" }),
        line,
        real(command("worktrees", "Worktrees…", null, () => openView("worktrees", { repo }), !status)),
        real(command("rename", "Rename in Merge Deck…", null, () => app.renameRepo(repo))),
        real(command("remove", "Remove Repository…", null, () => app.removeRepo(repo))),
        real(command("config", "Repository Settings…", "CmdOrCtrl+Alt+,", () => openView("config", { repo }), !status)),
      ],
    },
    {
      text: "Branch",
      items: [
        command("newBranch", "New Branch…", "CmdOrCtrl+Shift+N", () => act.newBranch(repo), busy),
        { ...command("renameBranch", "Rename…", "CmdOrCtrl+Shift+R", () => act.renameBranch(repo, own), busy || !branch), full: "Rename Branch…" },
        { ...command("deleteBranch", "Delete…", "CmdOrCtrl+Shift+D", () => act.deleteBranch(repo, own), busy || !branch), full: "Delete Branch…" },
        line,
        real(command("update", "Update from Default Branch…", "CmdOrCtrl+Shift+U", () => act.updateFromMain(repo), busy || !branch)),
        real(command("pulls", "Pull Requests…", keys.pulls, () => openView("pulls"), !group.some(hostOf))),
        real(command("newPull", "New Pull Request…", "CmdOrCtrl+R", () => openView("newPull", { repo }), busy || !branch || !hostOf(repo))),
        line,
        real(command("compare", "Compare with a Branch…", "CmdOrCtrl+Shift+B", () => pickBranch("compare"), !status || status.unborn)),
        real(command("merge", "Merge into Current Branch…", "CmdOrCtrl+Shift+M", () => act.merge(repo), busy || !branch)),
        real(command("squash", "Squash and Merge into Current Branch…", "CmdOrCtrl+Shift+H", () => act.merge(repo, undefined, "squash"), busy || !branch)),
        real(command("rebase", "Rebase Current Branch…", "CmdOrCtrl+Shift+E", () => act.merge(repo, undefined, "rebase"), busy || !branch)),
      ],
    },
    {
      text: "Commit",
      items: [
        command("commit", "Commit", null, () => (all ? app.commitAll() : act.commit(repo)), all ? blocked : busy || !repo.summary.trim()),
        command("commitAll", "Commit in All Repositories", "CmdOrCtrl+Alt+Enter", app.commitAll, blocked),
        command("amend", "Amend Last Commit", null, () => act.amend(repo), busy || status?.unborn, !!repo.amend),
        real(command("emptyCommit", "Empty Commit…", null, () => act.emptyCommit(repo), busy || (!repo.assumed && files.some((f) => f.staged)))),
        command("undoCommit", "Undo Last Commit", "CmdOrCtrl+Shift+Z", () => act.undoCommit(repo), busy || !status?.last),
        line,
        command("discardFile", settings.silent.discard ? "Discard Selected File" : "Discard Selected File…", null, () => act.discard(repo, [selected!]), locked || !selected),
        real({ ...command("openFile", `Open Selected File in ${editor}`, null, () => act.openEditor(repo, selected!.name), !selected), also: "editor" }),
      ],
    },
    mac && { text: "Window", items: [{ role: "minimize" }, { role: "zoom" }] },
    {
      text: "Help",
      items: [
        command("shortcuts", "Keyboard Shortcuts", "CmdOrCtrl+/", () => openView("shortcuts")),
        real(command("log", "Show Log File", null, act.showLog)),
        !mac && updateApp,
      ].filter((item) => item !== false),
    },
  ].filter(Boolean);
}

export const flat = (menus: CommandMenu[]) =>
  menus.flatMap((menu) => menu.items.filter((item): item is Command => !!item && "id" in item));

const codes: Record<string, string> = { Backspace: "Backspace", ",": "Comma", "/": "Slash", "`": "Backquote", "=": "Equal", "-": "Minus" };

// Compare physical keys, because Option changes the letter on a Mac.
export function matches(event: KeyboardEvent, key: string | null) {
  if (!key) return false;
  const parts = key.split("+");
  const last = parts.pop()!;
  const wants = (name: string) => parts.includes(name);
  const command = event.metaKey || (event.ctrlKey && !wants("Ctrl"));
  if (wants("CmdOrCtrl") !== command || wants("Ctrl") !== (event.ctrlKey && !command)) return false;
  if (wants("Alt") !== event.altKey) return false;
  // The plus sign needs Shift on many keyboards.
  if (wants("Shift") !== event.shiftKey && last !== "=") return false;
  if (event.key?.toLowerCase() === last.toLowerCase()) return true;
  if (last === "=" && event.key === "+") return true;
  const code = codes[last] ?? (/\d/.test(last) ? "Digit" + last : "Key" + last);
  // Follow the letters on the keyboard, unless Option turned them into something else.
  return event.code === code && (event.altKey || !/^[a-z]$/i.test(event.key ?? ""));
}

const symbols: Record<string, string> = mac
  ? { CmdOrCtrl: "⌘", Shift: "⇧", Alt: "⌥", Ctrl: "⌃", Backspace: "⌫" }
  : { CmdOrCtrl: "Ctrl+", Shift: "Shift+", Alt: "Alt+", Ctrl: "Ctrl+" };
const order = ["Ctrl", "Alt", "Shift", "CmdOrCtrl"];
export function showKey(key: string) {
  const parts = key.split("+");
  const last = parts.pop()!;
  if (mac) parts.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return parts.map((part) => symbols[part]).join("") + (symbols[last] ?? last);
}

// What the native menu needs to know: everything except the functions.
export const describe = (menus: CommandMenu[]): MenuDescription[] =>
  menus.map(({ text, items }) => ({
    text,
    items: items.map((item) => {
      if (!item) return { role: "line" };
      if (!("run" in item)) return item;
      const { run: _, also: __, full: ___, ...rest } = item;
      return rest;
    }),
  }));
