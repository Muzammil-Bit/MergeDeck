// What goes to Rust and what comes back. The types are written by a Rust test, see src-tauri/src/types.rs.
import type * as Rust from "./generated";
import type {
  Branches,
  Call,
  Cloneable,
  Comparison,
  Config,
  Details,
  Folders,
  Identity,
  Loaded,
  Look,
  NewPullMade,
  Page,
  Patch,
  Pieces,
  Pulls,
  Stash,
  Status,
  Tools,
  Touched,
  Undo,
  Worktree,
} from "./generated";
import type { Settings } from "./settings";

export type * from "./generated";

/** Rows or changed lines, without the last one. */
export type Range = [from: number, to: number];

/** Why a repository cannot follow. The interface has reasons of its own, and those may belong to no repository. */
export type Blocked = Pick<Rust.Blocked, "reason"> & Partial<Pick<Rust.Blocked, "dirty">> & { id: number | null };

/** Earlier versions stored `autoFetch` instead of `fetchEvery`. */
export type SavedSettings = Partial<Settings> & { autoFetch?: boolean };

export type Command = Call["cmd"];
type Requests = { [C in Call as C["cmd"]]: C["args"] };
export type Args<K extends Command> = Requests[K];

/**
 * What requests answer with. This follows `dispatch` in src-tauri/src/api.rs by hand.
 * One that is missing here is an error, and a wrong type is not noticed.
 */
interface Answers {
  load: Loaded;
  addRepository: number;
  folders: Folders;
  createRepository: number;
  clone: number;
  identity: Identity;
  tools: Tools;
  look: Look;
  status: Status;
  diff: Patch;
  discardLines: Undo | null;
  discard: Undo | null;
  authors: string[];
  stashes: Stash[];
  stashFiles: Touched[];
  branches: Branches;
  switch: Blocked[];
  /** The commit the branch was at before the operation. */
  finish: string | null;
  /** The commit the branch was at before. */
  cherryPick: string;
  /** The last commit of a deleted local branch. */
  deleteBranch: string | null;
  compare: Comparison;
  conflict: Pieces;
  worktrees: Worktree[];
  addWorktree: number;
  pulls: Pulls;
  createPull: NewPullMade;
  /** False when the website is still working on it. */
  actOnPull: boolean;
  /** False when the token is forgotten at the end. */
  saveToken: boolean;
  cloneable: Cloneable[];
  history: Page;
  details: Details;
  between: Patch;
  config: Config;

  // These only do something.
  saveProjects: null;
  saveSettings: null;
  removeRepository: null;
  relocate: null;
  saveIdentity: null;
  open: null;
  launch: null;
  reveal: null;
  browse: null;
  answer: null;
  cancel: null;
  report: null;
  showLog: null;
  stage: null;
  stageAll: null;
  stageLines: null;
  undoDiscard: null;
  storeStash: null;
  moveBack: null;
  ignore: null;
  commit: null;
  undoCommit: null;
  stash: null;
  restoreStash: null;
  dropStash: null;
  renameBranch: null;
  sync: null;
  merge: null;
  rebase: null;
  resolve: null;
  resolveWith: null;
  reopen: null;
  moveWorktree: null;
  removeWorktree: null;
  forgetToken: null;
  revert: null;
  reset: null;
  checkout: null;
  rewrite: null;
  tag: null;
  pushTag: null;
  deleteTag: null;
  saveConfig: null;
  lfs: null;
}
export type Answer<K extends Command> = Answers[K];

/** Requests that report their progress can also be cancelled. */
export interface Work<T> extends Promise<T> {
  cancel?: () => void;
}
export type Report = (text: string) => void;
type Rest<K extends Command> = {} extends Args<K>
  ? [args?: Args<K>, onProgress?: Report]
  : [args: Args<K>, onProgress?: Report];
export type Git = <K extends Command>(cmd: K, ...rest: Rest<K>) => Work<Answer<K>>;
