// Written by `cargo test` from the types in src-tauri. Do not edit.

export type Back = "soft" | "mixed" | "files";

/**
 * Why one repository cannot follow a branch switch.
 */
export type Blocked = { id: number, reason: string, 
/**
 * Putting local changes aside would help.
 */
dirty: boolean, };

export type Branch = { name: string, 
/**
 * The remote it lives on. Local branches have none.
 */
remote?: string, upstream?: string, time: number, 
/**
 * The folder that has it checked out.
 */
folder?: string, };

export type Branches = { main: string | null, list: Array<Branch>, };

export type Call = { "cmd": "load", "args": Record<symbol, never> }
  | { "cmd": "saveProjects", "args": { projects: Array<Project>, } }
  | { "cmd": "saveSettings", "args": { settings: import("./settings").Settings, } }
  | { "cmd": "addRepository", "args": { path: string, } }
  | { "cmd": "folders", "args": { typed: string, } }
  | { "cmd": "removeRepository", "args": { id: number, trash: boolean, } }
  | { "cmd": "relocate", "args": { id: number, path: string, } }
  | { "cmd": "createRepository", "args": { new: NewRepository, } }
  | { "cmd": "clone", "args": { url: string, path: string, } }
  | { "cmd": "identity", "args": Record<symbol, never> }
  | { "cmd": "saveIdentity", "args": { identity: Identity, } }
  | { "cmd": "tools", "args": Record<symbol, never> }
  | { "cmd": "open", "args": { id: number, app: string, file: string | null, terminal: boolean, } }
  | { "cmd": "launch", "args": { id: number, file: string, } }
  | { "cmd": "reveal", "args": { id: number, file: string | null, } }
  | { "cmd": "browse", "args": { url: string, } }
  | { "cmd": "answer", "args": { key: number, user: string | null, value: string | null, } }
  | { "cmd": "cancel", "args": { key: number, } }
  | { "cmd": "report", "args": { text: string, } }
  | { "cmd": "showLog", "args": Record<symbol, never> }
  | { "cmd": "status", "args": { id: number, } }
  | { "cmd": "diff", "args": { id: number, file: Target, unborn: boolean, view: View, } }
  | { "cmd": "stage", "args": { id: number, files: Array<string>, staged: boolean, } }
  | { "cmd": "stageAll", "args": { id: number, staged: boolean, } }
  | { "cmd": "stageLines", "args": { id: number, file: string, tag: string, view: View, lines: Array<[number, number]>, } }
  | { "cmd": "discardLines", "args": { id: number, file: string, tag: string, view: View, lines: Array<[number, number]>, } }
  | { "cmd": "discard", "args": { id: number, files: Array<string>, permanent: boolean, } }
  | { "cmd": "undoDiscard", "args": { id: number, undo: Undo, } }
  | { "cmd": "storeStash", "args": { id: number, hash: string, title: string, } }
  | { "cmd": "moveBack", "args": { id: number, from: string, to: string, how: Back, } }
  | { "cmd": "ignore", "args": { id: number, file: string, kind: IgnoreKind, } }
  | { "cmd": "commit", "args": { id: number, message: string, expected: Array<string>, options: CommitOptions, } }
  | { "cmd": "undoCommit", "args": { id: number, hash: string, } }
  | { "cmd": "authors", "args": { id: number, } }
  | { "cmd": "stashes", "args": { id: number, } }
  | { "cmd": "stash", "args": { id: number, files: Array<string>, message: string, } }
  | { "cmd": "stashFiles", "args": { id: number, base: string, hash: string, new: string | null, } }
  | { "cmd": "restoreStash", "args": { id: number, hash: string, } }
  | { "cmd": "dropStash", "args": { id: number, hash: string, } }
  | { "cmd": "branches", "args": { id: number, } }
  | { "cmd": "switch", "args": { ids: Array<number>, to: Switch, } }
  | { "cmd": "renameBranch", "args": { id: number, from: string, to: string, } }
  | { "cmd": "deleteBranch", "args": { id: number, branch: string, local: boolean, remote: string | null, } }
  | { "cmd": "sync", "args": { id: number, action: SyncAction, remote: string, branch: string, silent: boolean, } }
  | { "cmd": "compare", "args": { id: number, other: string, } }
  | { "cmd": "merge", "args": { id: number, other: string, squash: boolean, } }
  | { "cmd": "rebase", "args": { id: number, onto: string, } }
  | { "cmd": "resolve", "args": { id: number, files: Array<string>, side: Side, } }
  | { "cmd": "conflict", "args": { id: number, file: string, } }
  | { "cmd": "resolveWith", "args": { id: number, file: string, tag: string, choices: Array<Decision>, } }
  | { "cmd": "reopen", "args": { id: number, file: string, } }
  | { "cmd": "finish", "args": { id: number, action: Finish, } }
  | { "cmd": "worktrees", "args": { id: number, } }
  | { "cmd": "addWorktree", "args": { id: number, path: string, branch: string, create: boolean, } }
  | { "cmd": "moveWorktree", "args": { id: number, path: string, to: string, } }
  | { "cmd": "removeWorktree", "args": { id: number, path: string, force: boolean, } }
  | { "cmd": "pulls", "args": { id: number, remote: string, } }
  | { "cmd": "createPull", "args": { id: number, remote: string, new: NewPull, } }
  | { "cmd": "actOnPull", "args": { id: number, remote: string, number: number, head: string, step: PullStep, } }
  | { "cmd": "saveToken", "args": { id: number, remote: string, token: string, } }
  | { "cmd": "forgetToken", "args": { id: number, remote: string, } }
  | { "cmd": "cloneable", "args": Record<symbol, never> }
  | { "cmd": "history", "args": { id: number, tip: string, without: string | null, skip: number, only: Only, } }
  | { "cmd": "details", "args": { id: number, from: string | null, to: string, } }
  | { "cmd": "between", "args": { id: number, base: string, to: string, file: Target, view: View, } }
  | { "cmd": "revert", "args": { id: number, hash: string, } }
  | { "cmd": "reset", "args": { id: number, hash: string, } }
  | { "cmd": "checkout", "args": { id: number, hash: string, } }
  | { "cmd": "cherryPick", "args": { id: number, hashes: Array<string>, branch: Switch | null, } }
  | { "cmd": "rewrite", "args": { id: number, moved: Array<string>, after: string | null, message: string | null, } }
  | { "cmd": "tag", "args": { id: number, name: string, hash: string, message: string, remote: string | null, } }
  | { "cmd": "pushTag", "args": { id: number, remote: string, name: string | null, } }
  | { "cmd": "deleteTag", "args": { id: number, name: string, remote: string | null, } }
  | { "cmd": "look", "args": { id: number, } }
  | { "cmd": "config", "args": { id: number, } }
  | { "cmd": "saveConfig", "args": { id: number, config: NewConfig, opened: NewConfig, } }
  | { "cmd": "lfs", "args": { id: number, pattern: string, } };

export type Change = { name: string, 
/**
 * The old name of a renamed file.
 */
from?: string, code: string, staged: boolean, unstaged: boolean, 
/**
 * A submodule instead of a file.
 */
sub?: boolean, 
/**
 * Places that are still undecided in a file with conflicts. Missing when only a person can tell.
 */
conflicts?: number, 
/**
 * The side of a conflict that does not have the file.
 */
lacking?: Side, };

export type Check = { name: string, state: CheckState, 
/**
 * It may fail without holding up the merge.
 */
optional: boolean, };

export type CheckState = "ok" | "waiting" | "failed";

export type Cloneable = { name: string, url: string, site: Site, };

export type Commit = { hash: string, 
/**
 * More than one parent means a merge.
 */
parents: number, author: string, email: string, time: number, tags: Array<string>, title: string, 
/**
 * The name a file had in this commit, when the history of that file is shown.
 */
file?: string, };

export type CommitOptions = { amend: boolean, 
/**
 * Allow a commit without changes.
 */
empty: boolean, signOff: boolean, skipHooks: boolean, allowLarge: boolean, 
/**
 * Nothing is staged yet, so stage the expected files first.
 */
stage: boolean, };

export type Comparison = { hash: string, ahead: number, behind: number, 
/**
 * Files a merge would stop at.
 */
conflicts: Array<string>, };

export type Config = { remotes: Array<Remote>, ignore: string, 
/**
 * Only what this repository overrides.
 */
person: Person, global: Person, lfs: Lfs, };

export type Decision = "ours" | "theirs" | "both";

export type Details = { files: Array<Touched>, message: string, committer: string, email: string, time: number, };

/**
 * Errors the interface answers with more than their text. They travel as "[code]" in front of it.
 */
export type ErrorCode = "auth" | "behind" | "cancelled" | "dirty" | "heavy" | "hook" | "large" | "plain" | "signin" | "trash";

export type Finish = "continue" | "skip" | "abort";

export type Folder = { name: string, repo: boolean, };

/**
 * The folders in a folder, for finding a repository by typing.
 */
export type Folders = { path: string, 
/**
 * The folder above, written the way it can be typed.
 */
parent: string | null, 
/**
 * The folder itself is a repository.
 */
repo: boolean, folders: Array<Folder>, };

export type Identity = { defaultBranch: string, name: string, email: string, };

export type IgnoreKind = "file" | "folder" | "extension";

export type KnownPath = { path: string, missing: boolean, };

/**
 * The last commit, if no remote has it yet and it can be undone.
 */
export type Last = { hash: string, title: string, time: number, merge: boolean, };

export type Lfs = { installed: boolean, 
/**
 * The filters are set up for this user.
 */
ready: boolean, patterns: Array<string>, };

/**
 * Everything the interface needs to start.
 */
export type Loaded = { repos: Array<KnownPath | null>, projects: Array<Project>, settings: import("./api").SavedSettings | null, };

export type Look = { 
/**
 * Logos and app icons, the best one first.
 */
pictures: Array<string>, kind: string | null, };

/**
 * One entry of the menu bar. The interface describes the whole menu, so shortcuts,
 * buttons and menus can never disagree.
 */
export type MenuEntry = { id?: string, text?: string, key?: string | null, off?: boolean, checked?: boolean | null, role?: string | null, items?: Array<MenuEntry> | null, };

export type NewConfig = { remotes: Array<Remote>, ignore: string, person: Person, };

export type NewPull = { title: string, body: string, source: string, target: string, draft: boolean, 
/**
 * Numbers of work items on Azure DevOps.
 */
workItems: Array<number>, };

export type NewPullMade = { number: number, url: string, };

export type NewRepository = { path: string, name: string, description: string, readme: boolean, 
/**
 * Finished texts. The interface has the templates.
 */
ignore: string, license: string, branch: string, };

/**
 * Narrows the history down to a text or to one file.
 */
export type Only = { search: string | null, file: string | null, };

/**
 * An operation that waits for the user.
 */
export type Operation = { kind: OperationKind, 
/**
 * What is being merged, rebased or applied.
 */
name: string, 
/**
 * The branch it changes, when Git has left that branch for the moment.
 */
branch: string | null, step: number, total: number, };

export type OperationKind = "merge" | "squash" | "rebase" | "cherry-pick" | "revert";

export type Page = { commits: Array<Commit>, 
/**
 * Commits that no remote has. Only the first page reads them.
 */
local: Array<string>, more: boolean, };

export type Patch = { raw: string, tag: string, 
/**
 * The changed lines that are staged.
 */
staged: Array<[number, number]>, 
/**
 * Old and new size of a file without lines to show, such as a binary or a renamed one.
 */
sizes?: [number | null, number | null], };

export type Person = { name: string, email: string, };

/**
 * A part of a file with conflicts: text both sides agree on, or a place to decide.
 */
export type Piece = { text: string, } | { ours: string, theirs: string, };

export type Pieces = { tag: string, pieces: Array<Piece>, };

/**
 * A named group of repositories that are worked on together.
 */
export type Project = { id: number, name: string, repos: Array<number>, };

export type Pull = { number: number, title: string, body: string, url: string, author: string, mine: boolean, 
/**
 * Approved by the person who is signed in.
 */
approved: boolean, source: string, target: string, 
/**
 * The last commit. Approving and merging only work for what was on screen.
 */
head: string, draft: boolean, 
/**
 * It comes from a copy of the repository.
 */
fork: boolean, review: Review, checks: Array<Check>, conflicts: boolean, 
/**
 * It merges by itself once everything is fine.
 */
auto: boolean, };

export type PullStep = { "do": "approve" } | { "do": "merge", way: PullWay, 
/**
 * Delete the branch afterwards.
 */
tidy: boolean, 
/**
 * Wait for the checks and reviews, and merge then.
 */
wait: boolean, } | { "do": "hold" } | { "do": "close" } | { "do": "reopen" } | { "do": "ready" } | { "do": "describe", body: string, };

export type PullWay = "merge" | "squash" | "rebase";

export type Pulls = { site: Site, from: TokenFrom | null, list: Array<Pull>, 
/**
 * The ways to merge this repository allows.
 */
ways: Array<PullWay>, canWait: boolean, more: boolean, };

export type Question = { key: number, 
/**
 * The words of Git or SSH.
 */
text: string, 
/**
 * Set when this asks for a name and a password.
 */
signIn: Wanted | null, };

export type Remote = { name: string, url: string, };

export type Review = "none" | "approved" | "changes";

export type Side = "ours" | "theirs" | "done";

export type Site = "Azure DevOps" | "GitHub";

export type Stash = { hash: string, time: number, title: string, 
/**
 * The commit it was made on, and the commit with files that were new.
 */
base: string, new: string | null, };

/**
 * Everything the interface shows about a repository without opening it.
 */
export type Status = { remotes: Array<Remote>, fetched: number | null, operation: Operation | null, last: Last | null, stashes: number, 
/**
 * The remote only has commits that an amend or a rebase replaced here, so a force push is next.
 */
rewritten: boolean, head: string, branch: string, detached: boolean, files: Array<Change>, unborn: boolean, upstream: string | null, ahead: number, behind: number, };

export type Switch = { branch: string, create?: boolean, 
/**
 * Where a new branch starts. Without it, at the current commit.
 */
base?: string | null, 
/**
 * Put local changes aside first.
 */
stash?: boolean, };

export type SyncAction = "fetch" | "pull" | "merge" | "rebase" | "push" | "publish" | "force";

/**
 * What the interface knows about a changed file, which saves asking Git again.
 */
export type Target = { name: string, from?: string, code: string, staged?: boolean, unstaged?: boolean, };

/**
 * Where a sign-in came from.
 */
export type TokenFrom = "saved" | "cli" | "git";

export type Tools = { editors: Array<string>, terminals: Array<string>, };

export type Touched = { name: string, from?: string, code: string, sub?: boolean, 
/**
 * Binary files have no line counts.
 */
adds: number | null, dels: number | null, 
/**
 * The two commits to compare for this file.
 */
base: string, to: string, };

/**
 * How the files were before and right after they were discarded.
 */
export type Undo = object;

/**
 * How the viewer wants to see a patch.
 */
export type View = { 
/**
 * Hide changes that only touch whitespace.
 */
quiet: boolean, 
/**
 * Include the whole file around the changes.
 */
full: boolean, 
/**
 * Read it although it is large.
 */
large: boolean, };

export type Wanted = { 
/**
 * The server's address, without a name in it.
 */
place: string, user: string | null, 
/**
 * The address or a credential helper already decided the name.
 */
fixed: boolean, 
/**
 * The server refused the last try.
 */
refused: boolean, };

export type Worktree = { path: string, branch: string | null, head: string, 
/**
 * The first folder holds the repository itself.
 */
main: boolean, locked: boolean, missing: boolean, };
