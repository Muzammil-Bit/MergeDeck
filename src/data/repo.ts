import type { Change, ErrorCode, Status, SyncAction } from "./api";
import type { KnownRepo, Problem, Repo } from "../types";

// How a repository's Git status is read by the interface.
export const plural = (n: number, word: string) =>
  `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

export const nameOf = (path: string) => path.split(/[\\/]/).pop() || path;
// Windows writes folders with backslashes, and Git writes names with slashes everywhere.
const slashOf = (folder: string) => (/^([a-z]:|~)?\\/i.test(folder) ? "\\" : "/");
/** A folder that was typed may already end in a slash. */
export const joinPath = (folder: string, name: string) => (folder && name ? folder.replace(/[\\/]+$/, "") + slashOf(folder) + name : folder);
/** Where a file of a repository is on disk. */
export const pathIn = (root: string, file: string) => joinPath(root, file.replaceAll("/", slashOf(root)));
export const parentOf = (path: string) => path.replace(/[\\/][^\\/]*$/, "");
/** The name a clone gets from its address. */
export const guessName = (url: string) => nameOf(url.trim().replace(/[\\/]+$/, "").replace(/\.git$/, "").replace(/^.*:/, "/$&"));

// The home folder is the same for every path, so it only takes up space.
export const homely = (path: string) => path.replace(/^(\/Users|\/home|[A-Z]:\\Users)[\\/][^\\/]+(?=[\\/])/, "~");

export const short = (hash: string) => hash.slice(0, 7);

const codes: Record<ErrorCode, true> = {
  auth: true,
  behind: true,
  cancelled: true,
  dirty: true,
  heavy: true,
  hook: true,
  large: true,
  plain: true,
  signin: true,
  trash: true,
};
const isCode = (name: string): name is ErrorCode => Object.hasOwn(codes, name);

// Git errors with a "[code]" in front have an answer other than showing their text.
export function problem(error: unknown): Problem {
  const said = typeof error === "object" && error && "message" in error ? error.message : error;
  const text = String(said).replace(/^Error: /, "");
  const name = /^\[(\w+)\] /.exec(text)?.[1] ?? "";
  return isCode(name) ? { code: name, text: text.slice(name.length + 3) } : { code: null, text };
}

export function newRepo({ id, path, missing = false, name = nameOf(path) }: KnownRepo): Repo {
  return {
    id,
    path,
    name,
    missing,
    status: null,
    assumed: false,
    left: [],
    error: null,
    // rev counts requested refreshes, seen is the last one Git answered.
    rev: 0,
    seen: 0,
    tab: "changes",
    // The focused file and everything selected with it.
    file: null,
    files: [],
    filter: "",
    // The focused commit and everything selected with it.
    hash: null,
    hashes: [],
    log: null,
    compare: null,
    // The history can be narrowed down to a text or to one file.
    search: "",
    track: null,
    stashes: null,
    stash: null,
    summary: "",
    body: "",
    coauthors: null,
    amend: null,
    // Null follows the settings.
    signOff: null,
    skipHooks: false,
    busy: false,
    progress: null,
    // The branch a running switch goes to.
    switching: null,
    syncing: null,
    checked: null,
    unchecked: null,
    failure: null,
    // Takes back the last thing that was discarded, dropped or reset.
    undo: null,
    remote: null,
  };
}

export const branchOf = (repo: Repo) =>
  repo.status?.branch ?? (repo.error ? "Can't read repository" : "…");

export const isConflict = (file: Pick<Change, "code">) => file.code === "Conflict";
/** Somebody still has to decide something. Without markers it was resolved in an editor. */
export const isUndecided = (file: Pick<Change, "code" | "conflicts">) => isConflict(file) && file.conflicts !== 0;

// A running change. Menus only look at this, because a refresh is over before anybody clicks.
export const isBusy = (repo: Repo) => repo.busy || !!(repo.syncing && repo.syncing !== "fetch");

// What is on screen may be out of date for a moment, so nothing should be staged from it.
export const isLocked = (repo: Repo) => isBusy(repo) || repo.rev !== repo.seen;

export function kindOf(code: string) {
  if (code === "Conflict") return "Conflict";
  if (code === "A" || code === "?") return "New";
  if (code === "R" || code === "C") return "Renamed";
  return code === "D" ? "Deleted" : "Modified";
}

export const working: Record<SyncAction, string> = {
  fetch: "Fetching…",
  pull: "Pulling…",
  push: "Pushing…",
  publish: "Publishing…",
  merge: "Pulling…",
  rebase: "Pulling…",
  force: "Force pushing…",
};

// Where the current branch syncs to, and how far apart the two sides are.
export interface Tracking {
  /** Missing when the repository has no remotes, or while it was not read. */
  remote?: string;
  remotes: string[];
  target?: string;
  published?: boolean;
  canSync?: boolean;
  ahead: number;
  behind: number;
  /** The remote only has commits that were amended or rebased here, so they have to be replaced. */
  rewritten: boolean;
}

export function tracking(repo: Repo): Tracking {
  const status = repo.status;
  if (!status) return { remotes: [], ahead: 0, behind: 0, rewritten: false };
  const { upstream, branch, unborn, detached } = status;
  const remotes = status.remotes.map((r) => r.name);
  const remote = repo.remote && remotes.includes(repo.remote)
    ? repo.remote
    : (remotes.find((name) => upstream?.startsWith(name + "/")) ??
      remotes.find((name) => name === "origin") ??
      remotes[0]);
  const target = remote + "/" + branch;
  const published = !!remote && upstream === target;
  return {
    remote,
    remotes,
    target,
    published,
    canSync: !!remote && !detached && !unborn,
    ahead: published ? status.ahead : 0,
    behind: published ? status.behind : 0,
    rewritten: published && status.rewritten,
  };
}

// What pushing or pulling a whole project would do. A repository whose commits were rewritten
// is stuck, because somebody has to agree to replace those on the remote.
export interface SyncPlan {
  push: Repo[];
  pull: Repo[];
  stuck: Repo[];
}

export function syncPlan(repos: Repo[]): SyncPlan {
  const plan: SyncPlan = { push: [], pull: [], stuck: [] };
  for (const repo of repos) {
    const t = tracking(repo);
    if (!t.canSync || !repo.status || repo.status.operation) continue;
    if (t.rewritten) plan.stuck.push(repo);
    else if (t.behind) plan.pull.push(repo);
    // A new branch without commits of its own is not worth publishing yet.
    else if (t.ahead || (!t.published && repo.status.last)) plan.push.push(repo);
  }
  return plan;
}

// A repository inside this one is rarely meant to be part of a commit, and only Git knows if it can be.
export const isNested = (file: Pick<Change, "name" | "sub">) => !!file.sub || file.name.endsWith("/");

// Everything is part of the next commit until somebody chooses. Looking at a repository must not
// change its index, so files only count as staged here and Git stages them with the commit.
export function assume(status: Status, left: string[]): Pick<Repo, "status" | "assumed" | "left"> {
  const { files, operation } = status;
  const kept = left.filter((name) => files.some((f) => f.name === name));
  if (operation || files.some((f) => f.staged || isConflict(f))) return { status, assumed: false, left: kept };
  const out = new Set(kept);
  return {
    status: { ...status, files: files.map((f) => (out.has(f.name) || isNested(f) ? f : { ...f, staged: true, unstaged: false })) },
    assumed: true,
    left: kept,
  };
}

const stagedIn = (repo: Repo) => repo.status?.files.filter((f) => f.staged) ?? [];
// The repositories one message can be committed to at once, and how many files that takes.
export interface CommitPlan {
  targets: Repo[];
  files: number;
  hidden: number;
}

export function commitPlan(repos: Repo[]): CommitPlan {
  const targets = repos.filter(
    (r) => stagedIn(r).length > 0 && !r.amend && !r.status?.operation && !r.status?.files.some(isConflict),
  );
  const hides = (r: Repo) => (f: Change) => !f.name.toLowerCase().includes((r.filter ?? "").trim().toLowerCase());
  return {
    targets,
    files: targets.reduce((n, r) => n + stagedIn(r).length, 0),
    hidden: targets.reduce((n, r) => n + stagedIn(r).filter(hides(r)).length, 0),
  };
}

export interface Place {
  commit?: string;
  branch?: string;
  file?: string;
}

/** The website with pull requests that this repository belongs to. */
export function hostOf(repo: Repo): "Azure DevOps" | "GitHub" | null {
  const url = webAddress(repo);
  const host = url && new URL(url).hostname;
  return host === "dev.azure.com" ? "Azure DevOps" : host && /^(ssh\.)?github\./.test(host) ? "GitHub" : null;
}

/** GitHub knows the pictures of people. Other hosts' repositories keep the emails to themselves. */
export const onGitHub = (repo: Repo) => !!repo.status?.remotes.some((r) => /^(?:\w+:\/\/)?(?:[^@/]*@)?(?:ssh\.)?github\.com[:/]/.test(r.url));

// The page of a repository, commit, branch or file on the website that hosts it.
export function webAddress(repo: Repo, { commit, branch, file }: Place = {}) {
  const { remote } = tracking(repo);
  const url = repo.status?.remotes.find((r) => r.name === remote)?.url;
  const found =
    /^(?:https?:\/\/(?:[^@/]*@)?|(?:ssh:\/\/)?[^@/]+@)([^/:]+)(?::\d+)?[/:](.+?)(?:\.git)?\/?$/.exec(
      url ?? "",
    );
  if (!found) return null;
  let [, host, path] = found;
  // Azure DevOps has an older address for the same place, where the organisation is part of the host.
  const old = /^(?:vs-ssh|([\w-]+))\.visualstudio\.com$/.exec(host);
  if (old?.[1]) path = `${old[1]}/${path.replace(/^DefaultCollection\//i, "")}`;
  const azure = !!old || /^(?:ssh\.)?dev\.azure\.com$/.test(host);
  if (azure) {
    host = "dev.azure.com";
    path = path.replace(/^v3\/([^/]+)\/([^/]+)\//, "$1/$2/_git/");
  }
  const base = `https://${host}/${path}`;
  const escape = (text: string) => text.split("/").map(encodeURIComponent).join("/");
  if (azure) {
    if (commit) return `${base}/commit/${commit}`;
    if (branch) return `${base}?version=GB${encodeURIComponent(branch)}` + (file ? `&path=/${escape(file)}` : "");
    return base;
  }
  const part = host.includes("gitlab") ? "/-" : "";
  const bucket = host.includes("bitbucket");
  if (commit) return `${base}${part}/${bucket ? "commits" : "commit"}/${commit}`;
  if (branch)
    return `${base}${part}/${bucket ? "src" : file ? "blob" : "tree"}/${escape(branch)}` + (file ? "/" + escape(file) : "");
  return base;
}
