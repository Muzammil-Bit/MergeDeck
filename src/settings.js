import { useSyncExternalStore } from "react";

// Settings live outside of React, so changing one only redraws what reads it.
export const defaults = {
  // Other names for repositories, by ID.
  names: {},
  // Questions people have turned off.
  silent: {},
  theme: "system",
  dates: "relative",
  // What happens to local changes on a branch switch: bring, stash or ask.
  switching: "bring",
  autoFetch: true,
  editor: "",
  terminal: "",
  cloneFolder: "",
  split: false,
  quiet: false,
  tabSize: 4,
  zoom: 1,
  signs: false,
  underline: false,
  motion: true,
};

let current = defaults;
let store = () => {};
const readers = new Set();

export const getSettings = () => current;

export function startSettings(saved, save) {
  current = { ...defaults, ...saved };
  store = save;
  readers.forEach((read) => read());
}

export function setSettings(changes) {
  current = { ...current, ...changes };
  store(current);
  readers.forEach((read) => read());
}

export function useSettings() {
  return useSyncExternalStore(
    (read) => {
      readers.add(read);
      return () => readers.delete(read);
    },
    () => current,
  );
}

const units = [
  [60, "minute"],
  [3600, "hour"],
  [86400, "day"],
  [604800, "week"],
  [2629800, "month"],
  [31557600, "year"],
];

export function timeAgo(seconds) {
  const passed = Date.now() / 1000 - seconds;
  if (passed < 60) return "just now";
  const [size, word] = units.findLast(([size]) => passed >= size);
  const n = Math.floor(passed / size);
  return `${n} ${word}${n === 1 ? "" : "s"} ago`;
}

let exact, day;
export function fullDate(seconds) {
  exact ??= new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return exact.format(seconds * 1000);
}

export function showDate(seconds) {
  if (current.dates === "relative") return timeAgo(seconds);
  if (current.dates === "full") return fullDate(seconds);
  day ??= new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  return day.format(seconds * 1000);
}
