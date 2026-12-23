import { useEffect, useState } from "react";
import type { Branches } from "../data/api";
import type { Client, Repo } from "../types";

// The branches of each repository stay known after a menu closes. It then opens at its full height at once,
// and Git is only asked again if the repository was read since.
interface Entry {
  /** The state of the repository this belongs to. Null asks again. */
  seen: number | null;
  found?: Branches;
  reading?: Promise<void>;
}
const caches = new WeakMap<Client, Map<number, Entry>>();
const cacheOf = (client: Client) => caches.get(client) ?? caches.set(client, new Map()).get(client)!;

function read(client: Client, { id, seen }: Repo) {
  const cache = cacheOf(client);
  const known = cache.get(id);
  if (known?.seen === seen) return known.reading;
  const entry: Entry = { seen, found: known?.found };
  entry.reading = client.git("branches", { id }).then(
    (found) => void (entry.found = found),
    () => {
      entry.found ??= { main: null, list: [] };
      // Try again the next time.
      entry.seen = null;
    },
  );
  cache.set(id, entry);
  return entry.reading;
}

const keyOf = (repos: Repo[]) => repos.map((r) => r.id + ":" + r.seen).join();

// Branches by repository, or null until all of them are known.
export function useBranches(client: Client, repos: Repo[]): Map<number, Branches> | null {
  const [, redraw] = useState(0);
  useEffect(() => {
    let active = true;
    Promise.all(repos.map((r) => read(client, r))).then(() => active && redraw((n) => n + 1));
    return () => {
      active = false;
    };
  }, [keyOf(repos)]);
  const found = new Map<number, Branches>();
  for (const r of repos) {
    const list = cacheOf(client).get(r.id)?.found;
    if (!list) return null;
    found.set(r.id, list);
  }
  return found;
}

// Reads them before anybody opens the menu, once the repositories themselves are on screen.
export function usePreload(client: Client, repos: Repo[]) {
  const ready = repos.every((r) => r.seen);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => repos.forEach((r) => cacheOf(client).has(r.id) || read(client, r)), 200);
    return () => clearTimeout(timer);
  }, [client, ready, repos.map((r) => r.id).join()]);
}
