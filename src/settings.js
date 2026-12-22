import { useSyncExternalStore } from "react";

// Settings live outside of React, so changing one only redraws what reads it.
export const defaults = {
  // Other names for repositories, by ID.
  names: {},
  // Avatars people picked for repositories, by ID.
  avatars: {},
  // Questions people have turned off.
  silent: {},
  theme: "system",
  dates: "relative",
  // What happens to local changes on a branch switch: bring, stash or ask.
  switching: "bring",
  // Minutes between two looks at the remotes. Zero never looks.
  fetchEvery: 10,
  signOff: false,
  // The length from which a summary gets a warning. Zero never warns.
  summaryLimit: 72,
  editor: "",
  terminal: "",
  cloneFolder: "",
  split: false,
  quiet: false,
  tabSize: 4,
  codeSize: 12,
  codeFont: "",
  colours: true,
  zoom: 1,
  signs: false,
  underline: false,
  motion: true,
};

export const codeSizes = [10, 11, 12, 13, 14, 15, 16, 18];
export const rowHeight = ({ codeSize }) => codeSize + 8;

// The look is set on the page itself, so a new theme or size redraws nothing by hand.
function applyLook(s) {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.classList.toggle("underline", s.underline);
  root.classList.toggle("still", !s.motion);
  root.style.setProperty("--zoom", s.zoom);
  root.style.setProperty("--code-size", s.codeSize + "px");
  root.style.setProperty("--code-row", rowHeight(s) + "px");
  root.style.setProperty("--gutter", 46 + (s.codeSize - 12) * 4 + "px");
  const font = s.codeFont.replace(/["\\;{}]/g, "").trim();
  if (font) root.style.setProperty("--code-font", `"${font}"`);
  else root.style.removeProperty("--code-font");
}

let current = defaults;
let store = () => {};
const readers = new Set();

export const getSettings = () => current;

export function startSettings(saved, save) {
  // Earlier versions could only turn fetching on and off.
  const { autoFetch, ...rest } = saved ?? {};
  current = { ...defaults, ...(autoFetch === false && { fetchEvery: 0 }), ...rest };
  applyLook(current);
  store = save;
  readers.forEach((read) => read());
}

export function setSettings(changes) {
  current = { ...current, ...changes };
  applyLook(current);
  store(current);
  readers.forEach((read) => read());
}

// Names and avatars of repositories are no preference, so they stay.
export const resetSettings = () => setSettings({ ...defaults, names: current.names, avatars: current.avatars });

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
