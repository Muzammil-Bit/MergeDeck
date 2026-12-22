import { useSyncExternalStore } from "react";

// Profile pictures of commit authors by email. They are kept between starts, and looked up again after a week.
// Someone without a picture is remembered too, so nobody is looked up over and over.
const storageKey = "relay.people.v1";
const WEEK = 7 * 24 * 3600e3;
const PAUSE = 10 * 60e3;
const MOST = 2000;
let known = {};
try {
  known = JSON.parse(localStorage.getItem(storageKey)) ?? {};
} catch {
  // Storage may be unavailable in a private window.
}
const readers = new Set();
const subscribe = (read) => {
  readers.add(read);
  return () => readers.delete(read);
};
const keyOf = (email) => email.toLowerCase();
export const usePicture = (email) => useSyncExternalStore(subscribe, () => known[keyOf(email ?? "")]?.url);

function remember(found) {
  known = Object.fromEntries(Object.entries({ ...known, ...found }).slice(-MOST));
  readers.forEach((read) => read());
  try {
    localStorage.setItem(storageKey, JSON.stringify(known));
  } catch {
    // Without storage they are found again at the next start.
  }
}

const logs = new Map();
const asking = new Set();
const paused = new Map();

// Finds the authors in a history that are still unknown. One answer covers a hundred commits.
export async function meet(client, id, log) {
  logs.set(id, log);
  if (asking.has(id) || Date.now() < (paused.get(id) ?? 0)) return;
  asking.add(id);
  try {
    for (let i = 0; i < 5; i++) {
      // More commits may have arrived in the meantime.
      const { commits, local } = logs.get(id);
      const stale = (c) => c.email && !(Date.now() - known[keyOf(c.email)]?.at < WEEK);
      const next = commits.find((c) => stale(c) && !local.has(c.hash));
      if (!next) break;
      const answer = await client.git("people", { id, hash: next.hash });
      if (!answer) {
        paused.set(id, Date.now() + PAUSE);
        break;
      }
      const urls = new Map(answer);
      const at = Date.now();
      const found = { [keyOf(next.email)]: { url: null, at } };
      for (const c of commits) if (c.email && urls.has(c.hash)) found[keyOf(c.email)] = { url: urls.get(c.hash), at };
      remember(found);
    }
  } catch {
    // Offline or not allowed. Initials do until the next try.
    paused.set(id, Date.now() + PAUSE);
  } finally {
    asking.delete(id);
  }
}
