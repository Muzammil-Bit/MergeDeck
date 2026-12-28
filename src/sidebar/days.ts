import { getSettings, showDate } from "../data/settings";
import type { Commit } from "../types";

let clock: Intl.DateTimeFormat | undefined;
let weekday: Intl.DateTimeFormat | undefined;
let month: Intl.DateTimeFormat | undefined;

function dayOf(seconds: number) {
  const date = new Date(seconds * 1000);
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  // Rounded, because a day can be an hour longer or shorter.
  const days = Math.ceil((midnight.getTime() - date.getTime()) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "Last 7 days";
  month ??= new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
  return month.format(date);
}

/** When a commit was made, without repeating what the heading above it says. */
export function whenIn(day: string, seconds: number) {
  if (getSettings().dates !== "relative") return showDate(seconds);
  if (day === "Yesterday") return (clock ??= new Intl.DateTimeFormat(undefined, { timeStyle: "short" })).format(seconds * 1000);
  if (day === "Last 7 days") return (weekday ??= new Intl.DateTimeFormat(undefined, { weekday: "long" })).format(seconds * 1000);
  return showDate(seconds);
}

/** Headings between the commits of a history, by the row they stand above. */
export function headings(commits: Pick<Commit, "time">[], waits: (row: number) => boolean) {
  const marks = new Map<number, string>();
  const days: string[] = [];
  let waiting = 0;
  while (waiting < commits.length && waits(waiting)) waiting++;
  if (waiting) marks.set(0, "Not pushed");
  for (let i = 0; i < waiting; i++) days.push("Not pushed");
  let last = "";
  // A rebased commit can be older than the one below it, and must not start its day again.
  let time = Infinity;
  for (let i = waiting; i < commits.length; i++) {
    time = Math.min(time, commits[i].time);
    const day = dayOf(time);
    if (day !== last) marks.set(i, day);
    days.push(day);
    last = day;
  }
  return { marks, waiting, dayAt: (row: number) => days[row] };
}
