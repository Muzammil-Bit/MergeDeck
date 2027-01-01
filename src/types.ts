// Shapes that several parts of the interface share. What Rust answers with is in api.ts.
import type { ComponentType, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import type { Act } from "./app/actions";
import type { Branch, Commit, Decision, ErrorCode, Git, MenuEntry, Project, Question, Stash, Status, SyncAction, Undo, Work } from "./data/api";
import type { CommandMenu } from "./app/commands";
import type { RepositoryCache } from "./data/cache";
import type { ConfigTab } from "./dialogs/Config";
import type { SettingName, SettingsTab } from "./dialogs/Settings";
import type { Workspace } from "./app/workspace";

export type { Act, Branch, Commit, Project, Stash, Status, Undo, Workspace };

/** Scroll positions and choices that outlive the component they belong to. */
export interface Memory {
  scroll: Map<string, number>;
  /** The open file of a commit or stash. */
  files: Map<string, string>;
  choices: Map<string, Choices>;
}
/** How somebody resolved the conflicts of a file so far. `tag` is the content they belong to. */
export interface Choices {
  tag: string | null;
  list: (Decision | null)[];
}

// Repositories
export interface Draft {
  summary: string;
  body: string;
  coauthors: string | null;
}

/** One message for several repositories, with its own options. */
export interface SharedDraft extends Draft {
  signOff: boolean | null;
  skipHooks: boolean;
}

export interface Log {
  key: string;
  commits: Commit[];
  /** Commits that no remote has. */
  local: Set<string>;
  more?: boolean;
  error: string | null;
}

export interface Compared {
  ref: string;
  name: string;
  side: "ahead" | "behind";
}

export interface Repo extends Draft {
  id: number;
  path: string;
  name: string;
  missing: boolean;
  status: Status | null;
  /** Nothing is staged in Git, so `status` counts every file as staged except those in `left`. */
  assumed: boolean;
  /** Files that were unticked. */
  left: string[];
  error: string | null;
  rev: number;
  seen: number;
  tab: "changes" | "history" | "stash";
  file: string | null;
  files: string[];
  filter: string;
  hash: string | null;
  hashes: string[];
  log: Log | null;
  compare: Compared | null;
  search: string;
  track: string | null;
  stashes: Stash[] | null;
  stash: string | null;
  amend: { draft: Draft } | null;
  signOff: boolean | null;
  skipHooks: boolean;
  busy: boolean;
  progress: string | null;
  switching: string | null;
  syncing: SyncAction | null;
  /** When somebody last fetched or pulled, in milliseconds. Null once another sync or a problem came after. */
  checked: number | null;
  /** Why the last look at the remote failed. What is known about it may be out of date. */
  unchecked: string | null;
  failure: { text: string; hook?: boolean } | null;
  undo: (() => Promise<void>) | null;
  remote: string | null;
  /** The text to find in the open diff. Without one, the search is closed. */
  finding?: string | null;
}

export type Update = (id: number, changes: Partial<Repo>) => void;

// The desktop, or the sample that stands in for it
export interface KnownRepo {
  id: number;
  path: string;
  missing?: boolean;
  /** Only the sample names its repositories itself. */
  name?: string;
}

export interface Loaded {
  repos: KnownRepo[];
  projects: Project[];
}

interface Events {
  question: Question;
  menu: string;
}

export interface Client {
  sample?: boolean;
  cache: RepositoryCache;
  git: Git;
  load(): Promise<Loaded>;
  watch(id: number, refresh: () => void, onError: (error: unknown) => void): () => void;
  // The sample has none of these.
  pickFolder?(title: string): Promise<string | null>;
  pickFolders?(title: string): Promise<string[]>;
  content?(id: number, at: string | null, file: string): Promise<ArrayBuffer>;
  setMenu?(menus: MenuEntry[]): Promise<void>;
  on?<K extends keyof Events>(name: K, handler: (payload: Events[K]) => void): () => void;
  onDropFolders?(handler: (paths: string[]) => void, hover: (over: boolean) => void): Promise<() => void>;
  zoom?(factor: number): Promise<void>;
  /** Downloads a newer version of the app. Answers which one is ready, or null when there is none. */
  findUpdate?(): Promise<string | null>;
  forgetUpdate?(): Promise<void>;
  /** Restarts into the new version, so it only comes back when that failed. */
  installUpdate?(): Promise<void>;
}

// Menus
export interface MenuItem {
  text: string;
  /** Quiet words behind the text. */
  hint?: string;
  /** Null keeps the place empty, so the names still line up. */
  icon?: LucideIcon | null;
  off?: boolean;
  danger?: boolean;
  checked?: boolean;
  keys?: string;
  run?: () => unknown;
  items?: MenuItems;
}
/** Null draws a line. False leaves the entry out. */
export type MenuItems = (MenuItem | null | false)[];
export type OpenMenu = (event: ReactMouseEvent<HTMLElement>, items: MenuItems) => void;

export interface NoticeAction {
  label: string;
  run: () => unknown;
}
export type Notify = (text: string, error?: boolean, action?: NoticeAction | false | null) => void;

// Questions and forms
export type FormValue = string | boolean;
export interface FormOption {
  value: string;
  label: string;
  hint?: string;
  repo?: Repo;
}

// The functions in here are written as methods on purpose. That lets a form which knows the names
// of its values stand wherever any form is accepted.
export interface FormField<V = FormValues> {
  name: keyof V & string;
  type?: "text" | "password" | "check" | "choice" | "segments" | "repos" | "select" | "long" | "folder";
  label?: string;
  hint?: string;
  title?: string;
  placeholder?: string;
  value?: FormValue;
  options?: FormOption[];
  rows?: number;
  /** Select the text when the field gets the focus. */
  select?: boolean;
  /** Finished values that show up while somebody types a part of their name. */
  picks?: FormOption[];
  when?(values: V): boolean;
  /** Other values that follow from this one. */
  change?(value: FormValue, values: V, picked?: boolean): Partial<V>;
}
export type FormValues = Record<string, FormValue>;

/** Another question can follow from an answer. */
export type Next = FormConfig | null | void;
export interface FormConfig<V = FormValues> {
  title: string;
  text?: ReactNode;
  fields?: FormField<V>[];
  confirm?: string;
  cancel?: string;
  working?: string;
  danger?: boolean;
  wide?: boolean;
  /** The setting that turns this question off. */
  remember?: string;
  /** True or a reason keeps the form from being sent. */
  validate?(values: V): boolean | string;
  run?(values: V, progress: (shown: ReactNode) => void): Work<Next>;
  dismissed?(): void;
  help?(problem: Problem): ReactNode;
}
export type Ask = <V = FormValues>(config: FormConfig<V>) => void;

export interface Problem {
  code: ErrorCode | null;
  text: string;
}

// Changes to a repository
export type Perform = <T>(id: number, work: (progress: (text: string) => void) => Promise<T>) => Promise<T>;
export type Write = (id: number, work: () => Promise<unknown>, next?: Partial<Repo>) => Promise<boolean>;

// Dialogs
export type MergeKind = "merge" | "squash" | "rebase";
export type BranchMode = "switch" | "compare" | "cherryPick";
export type PickBranch = (mode: BranchMode, commits?: Commit[]) => void;
export type TopMenu = { name: "project" } | { name: "branch"; mode?: BranchMode; commits?: Commit[] };

/** What every dialog needs to be told by whoever opens it. */
export interface ViewArgs {
  /** `pick` replaces what the system's own folder dialog does. */
  add: { pick?: () => void };
  clone: { url?: string };
  create: { path?: string; name?: string };
  config: { repo: Repo; tab?: ConfigTab };
  /** Without a branch it starts at the first one. */
  merge: { repo: Repo; branch?: Branch; how: MergeKind };
  /** `starts` are the branches it can begin at, the current one first. A commit replaces them. */
  newBranch: { repo: Repo; commit?: Commit; starts: FormOption[]; taken: string[] };
  newPull: { repo: Repo };
  palette: {};
  pulls: {};
  /** Without a project it creates one. `stay` keeps open what is open now. */
  project: { project?: Project; stay?: boolean };
  /** `setting` opens its page and marks it. */
  settings: { tab?: SettingsTab; setting?: SettingName };
  shortcuts: {};
  worktrees: { repo: Repo; branch?: Branch };
}
export type ViewName = keyof ViewArgs;
type ViewRest<K extends ViewName> = {} extends ViewArgs[K] ? [props?: ViewArgs[K]] : [props: ViewArgs[K]];
export type OpenView = <K extends ViewName>(name: K, ...rest: ViewRest<K>) => void;

/** A dialog by its name, with the props that belong to this one. */
export type ShownView<K extends ViewName = ViewName> = { [N in K]: { name: N; props: ViewArgs[N] } }[K];
/** A question, or one of the dialogs. */
export type NextDialog<K extends ViewName = ViewName> =
  | { config: FormConfig; name?: undefined; props?: undefined }
  | (ShownView<K> & { config?: undefined });
/** One dialog on its way in, on screen or on its way out. */
export type OpenDialog<K extends ViewName = ViewName> = NextDialog<K> & { key: number; closing?: boolean; swap?: boolean };
/** The ones that can lie on top of the settings. */
export type OverName = "add" | "clone" | "config" | "create" | "project";
export type NextOver = NextDialog<OverName>;
export type Views = { [K in ViewName]: ComponentType<ViewProps & ViewArgs[K]> };
/** The code of all dialogs, which loads after the app. */
export type Dialogs = typeof import("./dialogs/views");

/** What the app hands to every dialog. Each one takes what it needs. */
export interface ViewProps {
  client: Client;
  act: Act;
  ask: Ask;
  notify: Notify;
  openMenu: OpenMenu;
  commands: CommandMenu[];
  manage: Manage;
  updates: Updates;
  added: (id: number) => Promise<void>;
  openFolder: (path: string) => Promise<void>;
  statusOf: (id: number) => Status | null;
  close: (next?: Next) => void;
}

export type Updates = ReturnType<typeof import("./app/updates").useUpdates>;

/** What the settings need to manage everything without changing what is open. */
export interface Manage {
  projects: Project[];
  repos: Repo[];
  project: Project | undefined;
  repo: Repo;
  group: Repo[];
  dialogs: Dialogs | undefined;
  run: (id: string) => void;
  openRepo: (id: number) => void;
  open: (projectId: number | null, id?: number) => void;
  saveProject: (value: ProjectDraft, stay?: boolean) => void;
  removeProject: (project: Project) => void;
  removal: (repo: Repo) => FormConfig<{ trash?: boolean }>;
  renaming: (repo: Repo) => FormConfig<{ name: string }>;
  moveTo: (id: number, path: string) => Promise<void>;
  added: (id: number) => Promise<void>;
  refreshAll: () => void;
  /** Dropped folders go to this handler until the answered function is called. */
  takeDrops: (handler: (paths: string[]) => void) => () => void;
}
export type ProjectDraft = Omit<Project, "id"> & { id?: number };

// Dragging
export type DragData =
  | { type: "repo"; id: number }
  | { type: "commit"; id: number; hash: string; hashes: string[] }
  | { type: "pane"; target: number }
  | { type: "branches"; id: number };
export type Zone = "center" | "left" | "right" | "top" | "bottom";
/** Where something would land if it was dropped now, and which kind of target that is. */
export interface Drop {
  zone?: Zone | "above" | "below" | "onto";
  // Onto a pane
  target?: number;
  next?: Workspace;
  blocked?: boolean;
  // Onto a commit or the branch button
  commit?: string;
  branch?: boolean;
}
