import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  type LucideIcon,
  Archive,
  ArrowDown,
  ArrowUp,
  CircleArrowUp,
  CloudDownload,
  Code,
  Columns2,
  FileDiff,
  Folder,
  FolderGit2,
  FolderInput,
  FolderPlus,
  FolderTree,
  GitBranch,
  GitBranchPlus,
  GitCommitHorizontal,
  GitCommitVertical,
  GitCompare,
  GitMerge,
  GitPullRequest,
  GitPullRequestCreate,
  Globe,
  History,
  Keyboard,
  Layers,
  ListFilter,
  Pencil,
  PencilLine,
  Pilcrow,
  RefreshCw,
  Scan,
  ScrollText,
  Search,
  Settings,
  SlidersHorizontal,
  SquareTerminal,
  TextSearch,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { NoMatch } from "../ui/Empty";
import Avatar from "../ui/Avatar";
import { Finder, Option } from "../ui/Finder";
import { flat, showKey } from "../app/commands";
import { branchOf } from "../data/repo";
import { Frame, Title } from "./Dialog";
import { settingEntries } from "./Settings";
import type { Branch, ViewProps } from "../types";

interface Entry {
  key: string;
  name: string;
  /** Only what the name leaves open. */
  note?: string;
  icon?: ReactNode;
  keys?: string | null;
  /** More words that find it. */
  also?: string;
  /** In the open project. */
  near?: boolean;
  /** What is open already. */
  here?: boolean;
  /** How much lower it ranks than an equal match. */
  behind?: number;
  run: () => unknown;
}

// The same icon stands for the same thing here and in the rest of the app.
const icons: Record<string, LucideIcon> = {
  settings: Settings,
  newProject: FolderGit2,
  create: FolderPlus,
  add: FolderInput,
  clone: CloudDownload,
  find: TextSearch,
  list: Search,
  filter: ListFilter,
  search: Search,
  changes: FileDiff,
  history: History,
  stashes: Archive,
  allRepositories: Layers,
  project: FolderGit2,
  branches: GitBranch,
  summary: PencilLine,
  split: Columns2,
  quiet: Pilcrow,
  actual: Scan,
  larger: ZoomIn,
  smaller: ZoomOut,
  push: ArrowUp,
  pushAll: ArrowUp,
  force: ArrowUp,
  pull: ArrowDown,
  pullAll: ArrowDown,
  fetch: RefreshCw,
  discardAll: Trash2,
  discardFile: Trash2,
  undoLast: Undo2,
  undoCommit: Undo2,
  stashAll: Archive,
  web: Globe,
  terminal: SquareTerminal,
  folder: Folder,
  editor: Code,
  openFile: Code,
  worktrees: FolderTree,
  rename: Pencil,
  renameBranch: Pencil,
  remove: Trash2,
  deleteBranch: Trash2,
  config: SlidersHorizontal,
  newBranch: GitBranchPlus,
  update: GitMerge,
  merge: GitMerge,
  squash: GitMerge,
  rebase: GitCommitVertical,
  pulls: GitPullRequest,
  newPull: GitPullRequestCreate,
  compare: GitCompare,
  commit: GitCommitHorizontal,
  commitAll: GitCommitHorizontal,
  emptyCommit: GitCommitHorizontal,
  amend: Pencil,
  shortcuts: Keyboard,
  log: ScrollText,
  updateApp: CircleArrowUp,
};

const LIMIT = 40;

// Without an icon the place stays empty, so the names still line up.
const draw = (Icon?: LucideIcon) => Icon && <Icon />;

// Every typed word has to start a word of the name or appear in it. Zero means no match.
export function score(name: string, words: string[]) {
  const text = name.toLowerCase();
  let total = 1;
  for (const word of words) {
    const at = text.indexOf(word);
    if (at < 0) return 0;
    total += at === 0 ? 4 : text.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(word)) ? 2 : 0.5;
  }
  // Of two equal matches the shorter name is meant more often.
  return total - text.length / 1000;
}

// Everything Merge Deck can do, open or switch to, found by typing.
export default function Palette({ client, act, close, commands, manage }: Pick<ViewProps, "client" | "act" | "close" | "commands" | "manage">) {
  const { repo, group, repos, projects } = manage;
  const [query, setQuery] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  useEffect(() => {
    let active = true;
    client.git("branches", { id: repo.id }).then((found) => active && setBranches(found.list), () => {});
    return () => {
      active = false;
    };
  }, []);

  // The choice runs once the palette is gone, so it cannot take the focus back from what opens next.
  const chosen = useRef<(() => unknown) | null>(null);
  useEffect(() => () => void (chosen.current && setTimeout(chosen.current)), []);
  const choose = (run: () => unknown) => () => {
    chosen.current = run;
    close();
  };

  const switchTo = (branch: Branch) => act.switchFromMenu([repo.id], branch.name, { base: branch.remote ?? null });
  const local = new Set(branches.filter((b) => !b.remote).map((b) => b.name));
  const actions: Entry[] = flat(commands)
    .filter((item) => !item.off && item.id !== "palette")
    .map((item) => ({
      key: "do:" + item.id,
      name: (item.full ?? item.text).replace("…", ""),
      icon: draw(icons[item.id]),
      keys: item.key && showKey(item.key),
      also: item.also,
      run: () => manage.run(item.id),
    }));
  const places: Entry[] = [
    ...repos.map((r) => ({
      key: "repo:" + r.id,
      name: r.name,
      note: branchOf(r) === "…" ? "Repository" : branchOf(r),
      icon: <Avatar repo={r} />,
      near: group.includes(r),
      here: r === repo,
      run: () => manage.openRepo(r.id),
    })),
    ...projects.map((p) => ({
      key: "project:" + p.id,
      name: p.name,
      note: "Project",
      icon: <FolderGit2 />,
      here: p === manage.project,
      run: () => manage.open(p.id),
    })),
  ];
  const switches: Entry[] = branches
    .filter((b) => (b.remote ? !local.has(b.name) : b.name !== repo.status?.branch))
    .map((b) => ({ key: `branch:${b.remote ?? ""}/${b.name}`, name: b.name, note: "Switch " + repo.name, icon: <GitBranch />, run: () => switchTo(b) }));

  // Doing something comes before setting it up. A setting that is an action as well is only listed as the action.
  const settings: Entry[] = settingEntries
    .filter(({ label }) => !actions.some((action) => action.name.toLowerCase() === label.toLowerCase()))
    .map(({ name, label, page, icon, also }) => ({
      key: "setting:" + name,
      name: label,
      note: "Settings · " + page,
      icon: draw(icon),
      also,
      behind: 2.5,
      run: () => act.openView("settings", { setting: name }),
    }));

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length
    ? [...actions, ...places, ...switches, ...settings]
        .map((item) => ({ item, rank: score(item.also ? `${item.name} ${item.also}` : item.name, words) }))
        .filter(({ rank }) => rank > 0)
        .sort((a, b) => b.rank - (b.item.behind ?? 0) - (a.rank - (a.item.behind ?? 0)))
        .map(({ item }) => item)
        .slice(0, LIMIT)
    : [...places.filter((p) => p.near && !p.here), ...actions];
  return (
    <Frame close={close} look="palette" finalFocus={() => !chosen.current}>
      <Title className="hidden-label">Find an action, setting, repository or branch</Title>
      <Finder label="Find an action, setting, repository or branch" query={query} setQuery={setQuery}>
        {shown.map((item) => (
          <Option key={item.key} icon={<span className="row-icon">{item.icon}</span>} name={item.name} note={item.note} onClick={choose(item.run)}>
            {item.keys && <kbd>{item.keys}</kbd>}
          </Option>
        ))}
        {!shown.length && <NoMatch text={query} />}
      </Finder>
    </Frame>
  );
}
