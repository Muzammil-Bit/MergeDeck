import { useEffect, useState } from "react";

// The branches of each repository stay known after a menu closes. It then opens at its full height at once,
// and Git is only asked again if the repository was read since.
const caches = new WeakMap();
const cacheOf = (client) => caches.get(client) ?? caches.set(client, new Map()).get(client);

function read(client, { id, seen }) {
  const cache = cacheOf(client);
  const known = cache.get(id);
  if (known?.seen === seen) return known.reading;
  const entry = { seen, found: known?.found };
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

const keyOf = (repos) => repos.map((r) => r.id + ":" + r.seen).join();

// Branches by repository, or null until all of them are known.
export function useBranches(client, repos) {
  const [, redraw] = useState(0);
  useEffect(() => {
    let active = true;
    Promise.all(repos.map((r) => read(client, r))).then(() => active && redraw((n) => n + 1));
    return () => {
      active = false;
    };
  }, [keyOf(repos)]);
  const found = repos.map((r) => [r.id, cacheOf(client).get(r.id)?.found]);
  return found.every(([, list]) => list) ? new Map(found) : null;
}

// Reads them before anybody opens the menu, once the repositories themselves are on screen.
export function usePreload(client, repos) {
  const ready = repos.every((r) => r.seen);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => repos.forEach((r) => cacheOf(client).has(r.id) || read(client, r)), 200);
    return () => clearTimeout(timer);
  }, [client, ready, repos.map((r) => r.id).join()]);
}
