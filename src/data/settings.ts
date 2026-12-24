import { useSyncExternalStore } from "react";

import type { SavedSettings } from "./api";

/** The look of a repository: a picture from inside of it, or an icon in a colour. */
export interface AvatarChoice {
  picture?: string;
  icon?: string;
  tone?: string;
}

export interface Settings {
  names: Record<number, string>;
  avatars: Record<number, AvatarChoice>;
  silent: Record<string, boolean>;
  unfolded: Record<number, boolean>;
  theme: "system" | "light" | "dark";
  dates: "relative" | "date" | "full";
  switching: "bring" | "stash" | "ask";
  fetchEvery: number;
  faces: boolean;
  updates: boolean;
  signOff: boolean;
  summaryLimit: number;
  editor: string;
  terminal: string;
  cloneFolder: string;
  split: boolean;
  quiet: boolean;
  tabSize: number;
  codeSize: number;
  codeFont: string;
  colours: boolean;
  zoom: number;
  signs: boolean;
  underline: boolean;
  motion: boolean;
}

// Settings live outside of React, so changing one only redraws what reads it.
export const defaults: Settings = {
  // Other names for repositories, by ID.
  names: {},
  // Avatars people picked for repositories, by ID.
  avatars: {},
  // Questions people have turned off.
  silent: {},
  // Projects people opened up or folded in the project menu, by ID. Otherwise only the open one shows its repositories.
  unfolded: {},
  theme: "system",
  dates: "relative",
  // What happens to local changes on a branch switch: bring, stash or ask.
  switching: "bring",
  // Minutes between two looks at the remotes. Zero never looks.
  fetchEvery: 10,
  // Ask GitHub for the profile pictures of commit authors.
  faces: true,
  // Look for new versions of the app and download them.
  updates: true,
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
export const rowHeight = ({ codeSize }: Pick<Settings, "codeSize">) => codeSize + 8;

// The look is set on the page itself, so a new theme or size redraws nothing by hand.
function applyLook(s: Settings) {
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.classList.toggle("underline", s.underline);
  root.classList.toggle("still", !s.motion);
  root.style.setProperty("--zoom", String(s.zoom));
  root.style.setProperty("--code-size", s.codeSize + "px");
  root.style.setProperty("--code-row", rowHeight(s) + "px");
  root.style.setProperty("--gutter", 46 + (s.codeSize - 12) * 4 + "px");
  const font = s.codeFont.replace(/["\\;{}]/g, "").trim();
  if (font) root.style.setProperty("--code-font", `"${font}"`);
  else root.style.removeProperty("--code-font");
}

let current = defaults;
let store: (settings: Settings) => unknown = () => {};
const readers = new Set<() => void>();

export const getSettings = () => current;

export function startSettings(saved: SavedSettings | null, save: (settings: Settings) => unknown) {
  // Earlier versions could only turn fetching on and off.
  const { autoFetch, ...rest } = saved ?? {};
  current = { ...defaults, ...(autoFetch === false && { fetchEvery: 0 }), ...rest };
  applyLook(current);
  store = save;
  readers.forEach((read) => read());
}

export function setSettings(changes: Partial<Settings>) {
  current = { ...current, ...changes };
  applyLook(current);
  store(current);
  readers.forEach((read) => read());
}

// Names, avatars and folded projects are no preference, so they stay.
export const resetSettings = () => setSettings({ ...defaults, names: current.names, avatars: current.avatars, unfolded: current.unfolded });

function subscribe(read: () => void) {
  readers.add(read);
  return () => void readers.delete(read);
}
export const useSettings = () => useSyncExternalStore(subscribe, () => current);

// The installed editor that opens while none is chosen.
let automatic = "";
export function setAutomaticEditor(name: string) {
  automatic = name;
  readers.forEach((read) => read());
}

/** What to call the editor. A custom command goes by the name of its program. */
export function editorName(unknown = "editor") {
  const chosen = current.editor.trim();
  // Names of known editors have spaces too, but no paths, quotes or options.
  if (!/[\\/%"']|\s-/.test(chosen)) return chosen || automatic || unknown;
  const program = /^(?:"[^"]*"|'[^']*'|[^\s"'])+/.exec(chosen)?.[0].replace(/["']/g, "") ?? "";
  const name = program.split(/[\\/]/).findLast(Boolean) ?? "";
  return name.replace(/\.(app|exe|cmd|bat)$/i, "") || unknown;
}
export const useEditorName = (unknown?: string) => useSyncExternalStore(subscribe, () => editorName(unknown));

const units: [seconds: number, word: string][] = [
  [60, "minute"],
  [3600, "hour"],
  [86400, "day"],
  [604800, "week"],
  [2629800, "month"],
  [31557600, "year"],
];

export function timeAgo(seconds: number) {
  const passed = Date.now() / 1000 - seconds;
  if (passed < 60) return "just now";
  const [size, word] = units.findLast(([size]) => passed >= size)!;
  const n = Math.floor(passed / size);
  return `${n} ${word}${n === 1 ? "" : "s"} ago`;
}

let exact: Intl.DateTimeFormat | undefined, day: Intl.DateTimeFormat | undefined;
export function fullDate(seconds: number) {
  exact ??= new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return exact.format(seconds * 1000);
}

export function showDate(seconds: number) {
  if (current.dates === "relative") return timeAgo(seconds);
  if (current.dates === "full") return fullDate(seconds);
  day ??= new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  return day.format(seconds * 1000);
}
