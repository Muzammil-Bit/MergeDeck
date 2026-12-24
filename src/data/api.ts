// What goes to Rust and what comes back. This mirrors `Call` in src-tauri/src/api.rs and the
// structs behind it, so a change there needs one here, too.
import type { Patch, Range } from "../diff/model";
import type { Settings } from "./settings";

export interface Remote {
  name: string;
  url: string;
}

export interface Change {
  name: string;
  /** The old name of a renamed file. */
  from?: string;
  code: string;
  staged: boolean;
  unstaged: boolean;
  /** A submodule instead of a file. */
  sub?: boolean;
  /** Places that are still undecided in a file with conflicts. Missing when only a person can tell. */
  conflicts?: number;
}

export type OperationKind = "merge" | "squash" | "rebase" | "cherry-pick" | "revert";
export interface Operation {
  kind: OperationKind;
  name: string;
  branch: string | null;
  step: number;
  total: number;
}

export interface Last {
  hash: string;
  title: string;
  time: number;
  merge: boolean;
}

export interface Status {
  head: string;
  branch: string;
  detached: boolean;
  files: Change[];
  unborn: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
  remotes: Remote[];
  fetched: number | null;
  operation: Operation | null;
  last: Last | null;
  stashes: number;
}

export interface View {
  quiet: boolean;
  full: boolean;
  large: boolean;
}

export interface Target {
  name: string;
  from?: string;
  code: string;
  staged?: boolean;
  unstaged?: boolean;
}

export interface Stash {
  hash: string;
  time: number;
  title: string;
  base: string;
  new: string | null;
}

export interface Branch {
  name: string;
  /** The remote it lives on. Local branches have none. */
  remote?: string;
  upstream?: string;
  time: number;
  /** The folder that has it checked out. */
  folder?: string;
}

export interface Branches {
  main: string | null;
  list: Branch[];
}

export interface Switch {
  branch: string;
  create?: boolean;
  base?: string | null;
  stash?: boolean;
}

export interface Blocked {
  /** Nothing when the request itself failed. */
  id: number | null;
  reason: string;
  dirty?: boolean;
}

export type SyncAction = "fetch" | "pull" | "merge" | "rebase" | "push" | "publish" | "force";

export interface Comparison {
  hash: string;
  ahead: number;
  behind: number;
  conflicts: string[];
}

export interface Worktree {
  path: string;
  branch: string | null;
  head: string;
  main: boolean;
  locked: boolean;
  missing: boolean;
}

export interface Commit {
  hash: string;
  parents: number;
  author: string;
  email: string;
  time: number;
  tags: string[];
  title: string;
  /** The name a file had in this commit, when the history of that file is shown. */
  file?: string;
}

export interface Page {
  commits: Commit[];
  local: string[];
  more: boolean;
}

export interface Touched {
  name: string;
  from?: string;
  code: string;
  sub?: boolean;
  /** Binary files have no line counts. */
  adds: number | null;
  dels: number | null;
  base: string;
  to: string;
}

export interface Details {
  files: Touched[];
  message: string;
  committer: string;
  email: string;
  time: number;
}

export type Side = "ours" | "theirs" | "done";
export type Decision = "ours" | "theirs" | "both";
export type Piece = { text: string; ours?: undefined; theirs?: undefined } | { text?: undefined; ours: string; theirs: string };
export interface Pieces {
  tag: string;
  pieces: Piece[];
}

/** How to bring files back. Only Rust looks inside. */
export type Undo = object;

export interface Project {
  id: number;
  name: string;
  repos: number[];
}

export interface Person {
  name: string;
  email: string;
}

export interface Identity extends Person {
  defaultBranch: string;
}

export interface Lfs {
  installed: boolean;
  ready: boolean;
  patterns: string[];
}

export interface Config {
  remotes: Remote[];
  ignore: string;
  /** Only what this repository overrides. */
  person: Person;
  global: Person;
  lfs: Lfs;
}

export interface Tools {
  editors: string[];
  terminals: string[];
}

/** The folders in a folder. */
export interface Folders {
  path: string;
  /** The folder above, written the way it can be typed. */
  parent: string | null;
  /** The folder itself is a repository. */
  repo: boolean;
  folders: { name: string; repo: boolean }[];
}

export type PullWay = "merge" | "squash" | "rebase";
export interface Pull {
  number: number;
  title: string;
  body: string;
  url: string;
  author: string;
  mine: boolean;
  /** Approved by the person who is signed in. */
  approved: boolean;
  source: string;
  target: string;
  /** The last commit. Approving and merging only work for what was on screen. */
  head: string;
  draft: boolean;
  /** It comes from a copy of the repository. */
  fork: boolean;
  review: "none" | "approved" | "changes";
  checks: { name: string; state: "ok" | "waiting" | "failed"; optional: boolean }[];
  conflicts: boolean;
  /** It merges by itself once everything is fine. */
  auto: boolean;
}

export interface Pulls {
  site: "Azure DevOps" | "GitHub";
  /** Where the sign-in came from. */
  from: "saved" | "cli" | "git" | null;
  list: Pull[];
  ways: PullWay[];
  canWait: boolean;
  more: boolean;
}

export interface NewPull {
  title: string;
  body: string;
  source: string;
  target: string;
  draft: boolean;
  workItems: number[];
}

export type PullStep =
  | { do: "approve" | "hold" | "close" | "reopen" | "ready" }
  | { do: "merge"; way: PullWay; tidy: boolean; wait: boolean }
  | { do: "describe"; body: string };

/** Earlier versions stored `autoFetch` instead of `fetchEvery`. */
export type SavedSettings = Partial<Settings> & { autoFetch?: boolean };

interface Id {
  id: number;
}
interface InFile extends Id {
  file: string;
}
interface AtHash extends Id {
  hash: string;
}
interface Lines extends InFile {
  tag: string;
  view: View;
  lines: Range[];
}

/** Every request by name. The ones that only do something answer with null. */
export interface Api {
  // The app
  load(args?: {}): { repos: ({ path: string; missing: boolean } | null)[]; projects: Project[]; settings: SavedSettings | null };
  saveProjects(args: { projects: Project[] }): null;
  saveSettings(args: { settings: Settings }): null;
  addRepository(args: { path: string }): number;
  folders(args: { typed: string }): Folders;
  removeRepository(args: Id & { trash: boolean }): null;
  relocate(args: Id & { path: string }): null;
  createRepository(args: {
    new: { path: string; name: string; description: string; readme: boolean; ignore: string; license: string; branch: string };
  }): number;
  clone(args: { url: string; path: string; branch: string }): number;
  identity(args?: {}): Identity;
  saveIdentity(args: { identity: Identity }): null;
  tools(args?: {}): Tools;
  open(args: Id & { app: string; file: string | null; terminal: boolean }): null;
  launch(args: InFile): null;
  reveal(args: Id & { file: string | null }): null;
  browse(args: { url: string }): null;
  /** `user` is only for a sign-in. */
  answer(args: { key: number; user: string | null; value: string | null }): null;
  cancel(args: { key: number }): null;
  report(args: { text: string }): null;
  showLog(args?: {}): null;
  look(args: Id): { pictures: string[]; kind: string | null };

  // Local work
  status(args: Id): Status;
  diff(args: Id & { file: Target; unborn: boolean; view: View }): Patch;
  stage(args: Id & { files: string[]; staged: boolean }): null;
  stageAll(args: Id & { staged: boolean }): null;
  stageLines(args: Lines): null;
  discardLines(args: Lines): Undo | null;
  discard(args: Id & { files: string[]; permanent: boolean }): Undo | null;
  undoDiscard(args: Id & { undo: Undo }): null;
  storeStash(args: AtHash & { title: string }): null;
  moveBack(args: Id & { from: string; to: string; soft: boolean }): null;
  ignore(args: InFile & { kind: "file" | "folder" | "extension" }): null;
  commit(
    args: Id & {
      message: string;
      expected: string[];
      options: { amend: boolean; empty: boolean; signOff: boolean; skipHooks: boolean; allowLarge: boolean; stage: boolean };
    },
  ): null;
  undoCommit(args: AtHash): null;
  authors(args: Id): string[];
  stashes(args: Id): Stash[];
  stash(args: Id & { files: string[]; message: string }): null;
  stashFiles(args: AtHash & { base: string; new: string | null }): Touched[];
  restoreStash(args: AtHash): null;
  dropStash(args: AtHash): null;

  // Branches and remotes
  branches(args: Id): Branches;
  switch(args: { ids: number[]; to: Switch }): Blocked[];
  renameBranch(args: Id & { from: string; to: string }): null;
  /** Answers with the last commit of a deleted local branch. */
  deleteBranch(args: Id & { branch: string; local: boolean; remote: string | null }): string | null;
  sync(args: Id & { action: SyncAction; remote: string; branch: string; silent: boolean }): null;
  compare(args: Id & { other: string }): Comparison;
  merge(args: Id & { other: string; squash: boolean }): null;
  rebase(args: Id & { onto: string }): null;
  resolve(args: Id & { files: string[]; side: Side }): null;
  conflict(args: InFile): Pieces;
  resolveWith(args: InFile & { tag: string; choices: Decision[] }): null;
  reopen(args: InFile): null;
  finish(args: Id & { action: "continue" | "skip" | "abort" }): null;
  worktrees(args: Id): Worktree[];
  addWorktree(args: Id & { path: string; branch: string; create: boolean }): number;
  moveWorktree(args: Id & { path: string; to: string }): null;
  removeWorktree(args: Id & { path: string; force: boolean }): null;

  // The website of a remote
  pulls(args: Id & { remote: string }): Pulls;
  createPull(args: Id & { remote: string; new: NewPull }): { number: number; url: string };
  /** False when the website is still working on it. */
  actOnPull(args: Id & { remote: string; number: number; head: string; step: PullStep }): boolean;
  /** False when the token is forgotten at the end. */
  saveToken(args: Id & { remote: string; token: string }): boolean;
  forgetToken(args: Id & { remote: string }): null;
  cloneable(args?: {}): { name: string; url: string; site: string }[];

  // History
  history(
    args: Id & { tip: string; without: string | null; skip: number; only: { search: string | null; file: string | null } },
  ): Page;
  details(args: Id & { from: string | null; to: string }): Details;
  between(args: Id & { base: string; to: string; file: Target; view: View }): Patch;
  revert(args: AtHash): null;
  reset(args: AtHash): null;
  checkout(args: AtHash): null;
  cherryPick(args: Id & { hashes: string[]; branch?: Switch }): null;
  rewrite(args: Id & { moved: string[]; after: string | null; message: string | null }): null;
  tag(args: AtHash & { name: string; message: string; remote: string | null }): null;
  pushTag(args: Id & { remote: string; name: string | null }): null;
  deleteTag(args: Id & { name: string; remote: string | null }): null;

  // Settings of one repository
  config(args: Id): Config;
  /** `opened` is what the settings showed at first. Only what differs from it is saved. */
  saveConfig(args: Id & Record<"config" | "opened", Pick<Config, "remotes" | "ignore" | "person">>): null;
  lfs(args: Id & { pattern: string }): null;
}

export type Command = keyof Api;
export type Args<K extends Command> = Parameters<Api[K]>[0];
export type Answer<K extends Command> = ReturnType<Api[K]>;

/** Requests that report their progress can also be cancelled. */
export interface Work<T> extends Promise<T> {
  cancel?: () => void;
}
export type Report = (text: string) => void;
type Rest<K extends Command> = undefined extends Args<K>
  ? [args?: Args<K>, onProgress?: Report]
  : [args: Args<K>, onProgress?: Report];
export type Git = <K extends Command>(cmd: K, ...rest: Rest<K>) => Work<Answer<K>>;
