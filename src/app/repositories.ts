import { useCallback, useRef, useState } from "react";
import type { Edit } from "./history";
import { assume, problem } from "../data/repo";
import type { Blocked, Report } from "../data/api";
import type { Client, Notify, Perform, Repo, Update, Write } from "../types";

/** All repositories, and the only way to change what is known about them. */
export function useRepositories(client: Client, start: () => Repo[]) {
  const [repos, setRepos] = useState(start);
  // Actions run across several steps, so they always read the newest state from here.
  const live = useRef(repos);
  const store = useCallback((next: Repo[] | ((repos: Repo[]) => Repo[])) => {
    live.current = typeof next === "function" ? next(live.current) : next;
    setRepos(live.current);
  }, []);
  const change = useCallback(
    (id: number, edit: Edit) => store((list) => list.map((r) => (r.id === id ? { ...r, ...edit(r) } : r))),
    [],
  );
  const update = useCallback<Update>((id, changes) => change(id, () => changes), []);
  const repoOf = useCallback((id: number) => live.current.find((r) => r.id === id)!, []);
  const revisions = useRef(new Map<number, number>());
  // While a switch writes its files, reading the repository would only slow it down.
  const quiet = useRef(new Set<number>());
  const refresh = useCallback((id: number): Promise<unknown> => {
    if (quiet.current.has(id)) return Promise.resolve();
    const rev = (revisions.current.get(id) ?? 0) + 1;
    revisions.current.set(id, rev);
    update(id, { rev });
    // Only the newest answer counts. Until it arrives, the last known state stays visible.
    const latest = () => revisions.current.get(id) === rev;
    return client.git("status", { id }).then(
      (status) => latest() && change(id, ({ left }) => ({ ...assume(status, left), error: null, seen: rev })),
      (e) => latest() && update(id, { status: null, error: problem(e).text, seen: rev }),
    );
  }, []);
  return { repos, live, store, change, update, repoOf, refresh, quiet: quiet.current };
}

/** Runs one change to a repository at a time. */
export function createRunner({
  notify,
  repoOf,
  update,
  change,
  refresh,
  quiet,
}: Pick<ReturnType<typeof useRepositories>, "repoOf" | "update" | "change" | "refresh" | "quiet"> & { notify: Notify }) {
  // Answers at once, so a double click cannot start the same Git command twice.
  const running = new Set<number>();
  // Runs one change to a repository at a time, then reads its state again. Fails like the change.
  const perform: Perform = async (id, work) => {
    if (running.has(id)) throw "Another Git action is running.";
    running.add(id);
    update(id, { busy: true, progress: null });
    try {
      return await work((progress) => update(id, { progress }));
    } finally {
      await refresh(id);
      running.delete(id);
      update(id, { busy: false, progress: null });
    }
  };
  // The same for actions without a dialog. Answers whether it worked.
  const write: Write = async (id, work, next) => {
    if (running.has(id)) return false;
    try {
      await perform(id, work);
      if (next) update(id, next);
      return true;
    } catch (e) {
      const { code, text } = problem(e);
      if (code !== "cancelled") notify(text, true);
      return false;
    }
  };
  // Answers with the repositories that stopped the action. Then none of them moved.
  async function lockAll(targets: number[], switching: string, work: (report: Report) => Promise<Blocked[]>) {
    const busy = targets.filter((id) => running.has(id) || (repoOf(id).syncing && repoOf(id).syncing !== "fetch"));
    if (busy.length) return busy.map((id) => ({ id, reason: "Another Git action is running." }));
    for (const id of targets) {
      running.add(id);
      quiet.add(id);
      update(id, { busy: true, switching, progress: null, failure: null });
    }
    let blocked: Blocked[];
    try {
      blocked = await work((text) => {
        const [progress] = /\d+%/.exec(text) ?? [];
        if (progress) for (const id of targets) update(id, { progress });
      });
    } catch (e) {
      blocked = [{ id: null, reason: problem(e).text }];
    }
    for (const id of targets) quiet.delete(id);
    await Promise.all(targets.map(refresh));
    for (const id of targets) {
      running.delete(id);
      // The branch is another one, so its history starts at the top again.
      change(id, (r) => ({
        busy: false,
        switching: null,
        progress: null,
        ...(!blocked.length && { hash: null, hashes: [], amend: null, ...r.amend?.draft }),
      }));
    }
    return blocked;
  }
  return { perform, write, lockAll };
}
