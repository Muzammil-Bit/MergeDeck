// How a repository's Git status is read by the interface.
export const plural = (n, word) =>
  `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

export const nameOf = (path) => path.split(/[\\/]/).pop() || path;

export const short = (hash) => hash.slice(0, 7);

// Git errors with a "[code]" in front have an answer other than showing their text.
export function problem(error) {
  const text = String(error?.message ?? error).replace(/^Error: /, "");
  const [, code = null, rest] = /^(?:\[(\w+)\] )?([^]*)$/.exec(text);
  return { code, text: rest };
}

export function newRepo({ id, path, missing = false, name = nameOf(path) }) {
  return {
    id,
    path,
    name,
    missing,
    status: null,
    error: null,
    // rev counts requested refreshes, seen is the last one Git answered.
    rev: 0,
    seen: 0,
    tab: "changes",
    // The focused file and everything selected with it.
    file: null,
    files: [],
    filter: null,
    // The focused commit and everything selected with it.
    hash: null,
    hashes: [],
    log: null,
    compare: null,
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
    syncing: null,
    failure: null,
    remote: null,
  };
}

export const branchOf = (repo) =>
  repo.status?.branch ?? (repo.error ? "Can't read repository" : "…");

export const isConflict = (file) => file.code === "Conflict";

// A running change. Menus only look at this, because a refresh is over before anybody clicks.
export const isBusy = (repo) => repo.busy || !!(repo.syncing && repo.syncing !== "fetch");

// What is on screen may be out of date for a moment, so nothing should be staged from it.
export const isLocked = (repo) => isBusy(repo) || repo.rev !== repo.seen;

export function kindOf(code) {
  if (code === "Conflict") return "Conflict";
  if (code === "A" || code === "?") return "New";
  if (code === "R" || code === "C") return "Renamed";
  return code === "D" ? "Deleted" : "Modified";
}

// Where the current branch syncs to, and how far apart the two sides are.
export function tracking(repo) {
  const status = repo.status;
  if (!status) return { remotes: [], ahead: 0, behind: 0 };
  const { upstream, branch, unborn, detached } = status;
  const remotes = status.remotes.map((r) => r.name);
  const remote = remotes.includes(repo.remote)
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
  };
}

// The page of a repository, commit, branch or file on the website that hosts it.
export function webAddress(repo, { commit, branch, file } = {}) {
  const { remote } = tracking(repo);
  const url = repo.status?.remotes.find((r) => r.name === remote)?.url;
  const found =
    /^(?:https?:\/\/(?:[^@/]*@)?|(?:ssh:\/\/)?[^@/]+@)([^/:]+)(?::\d+)?[/:](.+?)(?:\.git)?\/?$/.exec(
      url ?? "",
    );
  if (!found) return null;
  let [, host, path] = found;
  const azure = /^(?:ssh\.)?dev\.azure\.com$/.test(host);
  if (azure) {
    host = "dev.azure.com";
    path = path.replace(/^v3\/([^/]+)\/([^/]+)\//, "$1/$2/_git/");
  }
  const base = `https://${host}/${path}`;
  const escape = (text) => text.split("/").map(encodeURIComponent).join("/");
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
