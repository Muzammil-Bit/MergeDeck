import { useMemo } from "react";
import type { Change } from "./api";
import type { Commit, Repo, Stash } from "../types";

/** What the side column highlights. Without anything, `empty` and `why` tell the reason. */
export interface Selection {
  files?: Change[];
  file?: Change;
  commit?: Commit;
  commits?: Commit[];
  stash?: Stash;
  empty?: string | null;
  why?: "unborn" | "log" | "search" | "track" | "even" | "stash" | "error" | "filter" | "clean";
}

// What the side column highlights and the repository's pane displays.
export function selection(repo: Repo): Selection {
  const { status, error, log, compare, search, track } = repo;
  if (repo.tab === "history") {
    if (status?.unborn) return { empty: "No commits yet", why: "unborn" };
    if (log?.error) return { empty: log.error, why: "log" };
    if (!log) return { empty: null };
    const commit = log.commits.find((c) => c.hash === repo.hash) ?? log.commits[0];
    if (!commit)
      return {
        why: search ? "search" : track ? "track" : compare ? "even" : "unborn",
        empty:
          search || track
            ? "No commits found"
            : compare
              ? compare.side === "behind"
                ? `Nothing new on ${compare.name}`
                : `Everything is on ${compare.name}`
              : "No commits yet",
      };
    const chosen = new Set(repo.hashes);
    const commits = log.commits.filter((c) => chosen.has(c.hash));
    return { commit, commits: commits.length > 1 && commits.includes(commit) ? commits : [commit] };
  }
  if (repo.tab === "stash") {
    if (!repo.stashes) return { empty: null };
    const stash = repo.stashes.find((s) => s.hash === repo.stash) ?? repo.stashes[0];
    return stash ? { stash } : { empty: "No stashes", why: "stash" };
  }
  if (error) return { empty: error, why: "error" };
  if (!status) return { empty: null };
  const { files } = status;
  const text = repo.filter?.trim().toLowerCase();
  const shown = text ? files.filter((f) => f.name.toLowerCase().includes(text)) : files;
  const file = shown.find((f) => f.name === repo.file) ?? shown[0];
  if (file) return { files, file, empty: null };
  return files.length ? { files, empty: "No files match", why: "filter" } : { files, empty: "No local changes", why: "clean" };
}

export const useSelection = (repo: Repo) => {
  const { tab, status, error, file, filter, log, hash, hashes, compare, search, track, stashes, stash } = repo;
  return useMemo(
    () => selection(repo),
    [tab, status, error, file, filter, log, hash, hashes, compare, search, track, stashes, stash],
  );
};
