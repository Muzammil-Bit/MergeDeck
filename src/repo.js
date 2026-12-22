// How a repository's Git status is read by the interface.
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const nameOf = (path) => path.split(/[\\/]/).pop() || path;

export function newRepo({ id, path, name = nameOf(path) }) {
  return {
    id,
    path,
    name,
    status: null,
    error: null,
    // rev counts requested refreshes, seen is the last one Git answered.
    rev: 0,
    seen: 0,
    tab: "changes",
    file: null,
    hash: null,
    commits: null,
    historyError: null,
    summary: "",
    body: "",
    busy: false,
    syncing: null,
    failure: null,
    remote: null,
  };
}

export const branchOf = (repo) =>
  repo.status?.branch ?? (repo.error ? "Can't read repository" : "…");

// Git lists a partly staged file twice, once per side. Show it as one row.
export function changedFiles(status) {
  const files = new Map();
  for (const { name, status: code, staged } of status?.files ?? []) {
    const file = files.get(name) ?? { name, code, staged: false, unstaged: false };
    file[staged ? "staged" : "unstaged"] = true;
    if (code !== "M") file.code = code;
    files.set(name, file);
  }
  return [...files.values()];
}

export function kindOf(code) {
  if (code === "Conflict") return "Conflict";
  if (code === "A" || code === "?") return "New";
  return code === "D" ? "Deleted" : "Modified";
}

// Where the current branch syncs to, and how far apart the two sides are.
export function tracking(repo) {
  const status = repo.status;
  if (!status) return { remotes: [] };
  const { upstream, remotes, branch, unborn } = status;
  const detached = branch.startsWith("HEAD (");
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

export function timeAgo(seconds) {
  if (!seconds) return "Never fetched";
  const minutes = Math.floor((Date.now() / 1000 - seconds) / 60);
  if (minutes < 1) return "Fetched just now";
  if (minutes < 60) return `Fetched ${plural(minutes, "minute")} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Fetched ${plural(hours, "hour")} ago`;
  return `Fetched ${plural(Math.floor(hours / 24), "day")} ago`;
}
