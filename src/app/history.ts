import { useEffect, useRef } from "react";
import { problem } from "../data/repo";
import type { Page } from "../data/api";
import type { Client, Log, Notify, Repo } from "../types";

export type Edit = (repo: Repo) => Partial<Repo>;
type ChangeRepo = (id: number, edit: Edit) => void;

// Reads the first page again and keeps the older pages if nothing below it changed.
function joinLog(old: Log | null, page: Page, key: string): Log {
  const local = new Set(page.local);
  const fresh: Log = { key, commits: page.commits, local, more: page.more, error: null };
  if (old?.key !== key || old.commits.length <= page.commits.length) return fresh;
  const same = page.commits.every((c, i) => c.hash === old.commits[i].hash);
  return same ? { ...fresh, commits: [...page.commits, ...old.commits.slice(page.commits.length)], more: old.more } : fresh;
}

const queryOf = ({ compare, search, track }: Repo) => ({
  ...(!compare
    ? { tip: "HEAD", without: null }
    : compare.side === "behind"
      ? { tip: compare.ref, without: "HEAD" }
      : { tip: "HEAD", without: compare.ref }),
  only: { search: search.trim() || null, file: track },
});
const keyOf = (repo: Repo) => JSON.stringify(queryOf(repo));

// One of these runs for every repository in the open project, so all of their
// branches and changes stay current and not only the selected one's.
export function Live({
  client,
  repo,
  refresh,
  change,
  notify,
}: {
  client: Client;
  repo: Repo;
  refresh: (id: number) => void;
  change: ChangeRepo;
  notify: Notify;
}) {
  const { id, name, tab, seen } = repo;
  useEffect(() => {
    refresh(id);
    return client.watch(
      id,
      () => refresh(id),
      () => notify("Live refresh is unavailable for " + name),
    );
  }, [id]);
  const unborn = repo.status?.unborn;
  const query = queryOf(repo);
  const key = keyOf(repo);
  useEffect(() => {
    if (tab !== "history" || !seen || unborn !== false) return;
    let active = true;
    client.git("history", { id, ...query, skip: 0 }).then(
      (page) => active && change(id, (r) => ({ log: joinLog(r.log, page, key) })),
      (e) => active && change(id, () => ({ log: { key, commits: [], local: new Set(), error: problem(e).text } })),
    );
    return () => {
      active = false;
    };
  }, [id, tab, seen, unborn, key]);
  useEffect(() => {
    if (tab !== "stash" || !seen) return;
    let active = true;
    client.git("stashes", { id }).then(
      (stashes) => active && change(id, () => ({ stashes })),
      (e) => active && notify(problem(e).text, true),
    );
    return () => {
      active = false;
    };
  }, [id, tab, seen]);
  return null;
}

/** Reads the next page of a history, once at a time. */
export function useReadMore(client: Client, repoOf: (id: number) => Repo, change: ChangeRepo, notify: Notify) {
  const loading = useRef(new Set<number>());
  return async function readMore(id: number) {
    const { log } = repoOf(id);
    // The next page of an older search does not belong to the new one.
    if (!log?.more || log.key !== keyOf(repoOf(id)) || loading.current.has(id)) return;
    loading.current.add(id);
    try {
      const page = await client.git("history", { id, ...queryOf(repoOf(id)), skip: log.commits.length });
      change(id, (r) => (r.log === log ? { log: { ...log, commits: [...log.commits, ...page.commits], more: page.more } } : {}));
    } catch (e) {
      notify(problem(e).text, true);
    }
    loading.current.delete(id);
  }
}
