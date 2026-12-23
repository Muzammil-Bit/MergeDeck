import { isConflict } from "./repo";
import type { Commit, Repo } from "../types";

// How several repositories read as one project.

/** The branch most repositories are on. Without a majority there is none. */
export function sharedBranch(repos: Repo[]): { name: string; count: number } | null {
  const counts = new Map<string, number>();
  for (const { switching, status } of repos) {
    const name = switching ?? status?.branch;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const [first, second] = [...counts].sort((a, b) => b[1] - a[1]);
  if (!first || (repos.length > 1 && first[1] === (second?.[1] ?? 0))) return null;
  return { name: first[0], count: first[1] };
}

/** Why one message for the whole project cannot be used here. Null when it can. */
export function leftOut({ amend, status }: Repo): string | null {
  if (!status?.files.length) return null;
  if (amend) return "until you finish amending its last commit";
  const { operation } = status;
  if (operation) return `until its ${{ merge: "merge", squash: "merge", rebase: "rebase", "cherry-pick": "copied commits", revert: "revert" }[operation.kind]} is finished`.replace("commits is", "commits are");
  return status.files.some(isConflict) ? "until its conflicts are resolved" : null;
}

export interface Part {
  repo: Repo;
  commit: Commit;
}

// One message committed to several repositories makes commits moments apart.
const APART = 600;
export const sameChange = (a: Commit, b: Commit) =>
  a.title === b.title && a.email === b.email && a.author === b.author && Math.abs(a.time - b.time) <= APART;

/** The histories of several repositories in one list, newest first. */
export interface Timeline {
  /** The same change in several repositories is one entry. */
  entries: Part[][];
  /** The repository whose next page is needed before the list can go on. */
  next: number | null;
  loading: boolean;
}

// Every repository keeps the order Git gave its commits, so this merges the lists instead of sorting them.
export function timeline(repos: Repo[]): Timeline {
  const read = repos.filter((r) => !r.error && !r.status?.unborn);
  const loading = read.some((r) => !r.log);
  const lists = read.flatMap((repo) => (repo.log ? [{ repo, log: repo.log, at: 0 }] : []));
  const entries: Part[][] = [];
  for (;;) {
    let best: (typeof lists)[number] | undefined;
    for (const list of lists) {
      const commit = list.log.commits[list.at];
      // Its next commit may be newer than all the others.
      if (!commit && list.log.more) return { entries, next: list.repo.id, loading };
      if (commit && (!best || commit.time > best.log.commits[best.at].time)) best = list;
    }
    if (!best) return { entries, next: null, loading };
    const part = { repo: best.repo, commit: best.log.commits[best.at++] };
    let same: Part[] | undefined;
    for (let i = entries.length - 1; i >= 0 && entries[i][0].commit.time - part.commit.time <= APART; i--)
      if (sameChange(entries[i][0].commit, part.commit) && entries[i].every((p) => p.repo !== part.repo)) {
        same = entries[i];
        break;
      }
    if (same) same.push(part);
    else entries.push([part]);
  }
}

/** The same change in other repositories, as far as their histories were read. */
export const elsewhere = (repos: Repo[], repo: Repo, commit: Commit): Part[] =>
  repos.flatMap((other) => {
    const found = other.id !== repo.id && other.log?.commits.find((c) => sameChange(c, commit));
    return found ? [{ repo: other, commit: found }] : [];
  });
