import type { Range } from "../data/api";
import type { Coloured } from "./highlight";

// Store offsets and line numbers. Only the visible slice becomes individual strings.
export const CONTEXT = 0,
  ADD = 1,
  DEL = 2,
  HUNK = 3,
  NOTE = 4,
  // A row on one side of a side-by-side view with nothing next to it.
  BLANK = 5;

const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)/;

export interface Hunk {
  row: number;
  end: number;
  title: string;
  old: number;
  now: number;
}

export interface Parsed {
  raw: string;
  head: string[];
  starts: Uint32Array;
  kinds: Uint8Array;
  olds: Uint32Array;
  news: Uint32Array;
  order: Uint32Array;
  pairs: Int32Array;
  hunks: Hunk[];
  count: number;
  adds: number;
  dels: number;
  widest: number;
  /** Colours by row, filled while rows come into view. */
  tokens?: Map<number, Coloured>;
}

/** A hidden part of the file. A hunk of -1 has no changes below it. */
export interface Fold {
  from: number;
  to: number;
  title: string;
  hunk: number;
}

export interface Arranged {
  length: number;
  left: Int32Array;
  right: Int32Array | null;
  folds: Fold[];
  EMPTY: number;
}

export interface Hit {
  row: number;
  from: number;
  to: number;
}

export function parse(raw: string): Parsed {
  let lines = 1;
  for (let i = raw.indexOf("\n"); i !== -1; i = raw.indexOf("\n", i + 1)) lines++;
  const starts = new Uint32Array(lines),
    kinds = new Uint8Array(lines),
    olds = new Uint32Array(lines),
    news = new Uint32Array(lines),
    // The position among all changed lines, which is how Rust names a line.
    order = new Uint32Array(lines),
    // The row this one replaces or is replaced by.
    pairs = new Int32Array(lines).fill(-1);
  const hunks: Hunk[] = [],
    head: string[] = [];
  let count = 0,
    adds = 0,
    dels = 0,
    before = 0,
    after = 0,
    old = 0,
    now = 0,
    widest = 0,
    // Rows of the current run of removed and then added lines.
    removed = 0,
    added = 0;
  function push(kind: number, start: number) {
    starts[count] = start;
    kinds[count] = kind;
    return count++;
  }
  function pair(end: number) {
    if (removed && removed === added)
      for (let i = 1; i <= added; i++) {
        pairs[end - i] = end - i - added;
        pairs[end - i - added] = end - i;
      }
    removed = added = 0;
  }
  for (let at = 0; at < raw.length; ) {
    let end = raw.indexOf("\n", at);
    if (end < 0) end = raw.length;
    const c = raw[at];
    // The counts in the hunk header decide what is content, so "--- x" can be a removed line.
    if (c === "\\") {
      // The note about a missing line break may stand between both halves of a pair.
      if (!removed || added) pair(count);
      else removed = added = 0;
      push(NOTE, at);
    } else if (before > 0 || after > 0) {
      if (end - at > widest) widest = end - at;
      if (c === "+") {
        order[count] = adds++ + dels;
        news[push(ADD, at)] = now++;
        after--;
        added++;
      } else if (c === "-") {
        if (added) pair(count);
        order[count] = adds + dels++;
        olds[push(DEL, at)] = old++;
        before--;
        removed++;
      } else {
        pair(count);
        olds[count] = old++;
        news[push(CONTEXT, at)] = now++;
        before--;
        after--;
      }
    } else {
      const line = raw.slice(at, Math.min(end, at + 4096));
      const m = range.exec(line);
      if (m) {
        pair(count);
        old = +m[1];
        before = +(m[2] ?? 1);
        now = +m[3];
        after = +(m[4] ?? 1);
        const row = push(HUNK, at);
        olds[row] = old;
        news[row] = now;
        // The end is known once the next hunk is.
        hunks.push({ row, end: 0, title: m[5], old, now: after ? now : now + 1 });
      } else if (line) head.push(line);
    }
    at = end + 1;
  }
  pair(count);
  hunks.forEach((h, i) => {
    h.end = hunks[i + 1]?.row ?? count;
  });
  return { raw, head, starts, kinds, olds, news, order, pairs, hunks, count, adds, dels, widest };
}

// What the lines above the first hunk say about the file itself.
export function facts(head: string[]) {
  const find = (start: string) =>
    head.find((line) => line.startsWith(start))?.slice(start.length);
  const mode: Record<string, string> = { 100644: "normal", 100755: "executable", 120000: "link", 160000: "submodule" };
  const name = (value = "") => mode[value] ?? value;
  const [from, to] = [find("old mode "), find("new mode ")];
  return {
    binary: head.some((line) => line.startsWith("Binary files ")),
    from: find("rename from ") ?? find("copy from "),
    mode: to && `Changed from ${name(from)} to ${name(to)} file`,
    created: !!find("new file mode "),
    deleted: !!find("deleted file mode "),
  };
}

const units = ["bytes", "KB", "MB", "GB"];
export function sizeOf(bytes: number) {
  let unit = 0;
  while (bytes >= 1024 && unit < 3) {
    bytes /= 1024;
    unit++;
  }
  return `${unit ? bytes.toFixed(1) : bytes} ${units[unit]}`;
}

/** Such as "7.0 KB → 8.3 KB (+1.3 KB)", or one size when a side is missing. */
export function sizeChange(before?: number | null, after?: number | null) {
  if (before == null || after == null) return sizeOf(before ?? after ?? 0);
  const grown = after - before;
  return `${sizeOf(before)} → ${sizeOf(after)}` + (grown ? ` (${grown > 0 ? "+" : "−"}${sizeOf(Math.abs(grown))})` : "");
}

/** The sizes of a file stored with Git LFS, whose diff only shows its pointer. */
export function pointerSizes(raw: string): [number | null, number | null] | undefined {
  if (!/^[+ -]version https:\/\/git-lfs/m.test(raw.slice(0, 1000))) return;
  const find = (side: string) => {
    const size = raw.match(new RegExp(`^[ ${side}]size (\\d+)$`, "m"))?.[1];
    return size ? +size : null;
  };
  return [find("-"), find("+")];
}

const NEAR = 3;

// Which rows are on screen, in order. Hidden parts of the file become one row each.
// `open` lists ranges of new line numbers that were expanded by hand.
export function arrange(
  parsed: Parsed,
  { full = false, split = false, open = [] }: { full?: boolean; split?: boolean; open?: Range[] } = {},
): Arranged {
  const { kinds, news, hunks, count } = parsed;
  const folds: Fold[] = [];
  const left: number[] = [];
  const right: number[] = split ? [] : left;
  // Rows below zero are folds, so one number says everything about a row.
  const fold = (from: number, to: number, title: string, hunk: number) => {
    folds.push({ from, to, title, hunk });
    left.push(-folds.length);
    if (split) right.push(-folds.length);
  };
  const EMPTY = 2 ** 31 - 1;
  function add(from: number, to: number) {
    if (!split) {
      for (let i = from; i < to; i++) left.push(i);
      return;
    }
    for (let i = from; i < to; ) {
      if (kinds[i] === CONTEXT) {
        left.push(i);
        right.push(i++);
        continue;
      }
      const sides: [number[], number[]] = [[], []];
      let last = 0;
      for (; i < to && kinds[i] !== CONTEXT; i++) {
        if (kinds[i] !== NOTE) last = kinds[i] === ADD ? 1 : 0;
        sides[last].push(i);
      }
      const size = Math.max(sides[0].length, sides[1].length);
      for (let k = 0; k < size; k++) {
        left.push(sides[0][k] ?? EMPTY);
        right.push(sides[1][k] ?? EMPTY);
      }
    }
  }
  if (!full) {
    let previous = 0;
    hunks.forEach((h, i) => {
      // The lines between the last hunk and this one.
      fold(previous + 1, h.now - 1, h.title, i);
      add(h.row + 1, h.end);
      for (let k = h.end - 1; k > h.row; k--)
        if (news[k]) {
          previous = news[k];
          break;
        }
    });
    // Fewer than three unchanged lines at the end means the file ends there.
    let tail = 0;
    while (tail < NEAR && kinds[count - 1 - tail] === CONTEXT) tail++;
    if (tail === NEAR) fold(previous + 1, Infinity, "", -1);
  } else if (hunks.length) {
    const visible = new Uint8Array(count);
    for (let i = 1; i < count; i++)
      if (kinds[i] !== CONTEXT)
        visible.fill(1, Math.max(1, i - NEAR), Math.min(count, i + NEAR + 1));
    // New line numbers grow with the rows, so a range is found with two searches.
    const rowOf = (line: number) => {
      let low = 1,
        high = count;
      while (low < high) {
        const middle = (low + high) >> 1;
        let probe = middle;
        while (probe < count && !news[probe]) probe++;
        if (probe < count && news[probe] < line) low = probe + 1;
        else high = middle;
      }
      return low;
    };
    for (const [from, to] of open) visible.fill(1, rowOf(from), Math.min(count, to === Infinity ? count : rowOf(to + 1)));
    let hunk = 0;
    for (let i = 1; i < count; ) {
      let end = i;
      while (end < count && visible[end] === visible[i]) end++;
      if (visible[i]) {
        if (i === 1) fold(1, 0, "", hunk++);
        add(i, end);
      } else fold(news[i], news[end - 1], "", end < count ? hunk++ : -1);
      i = end;
    }
  }
  return {
    length: left.length,
    left: Int32Array.from(left),
    right: split ? Int32Array.from(right) : null,
    folds,
    EMPTY,
  };
}

/** The new line numbers from a fold to the next one. */
export function reach({ news, count }: Parsed, { folds }: Arranged, fold: Fold) {
  const next = folds[folds.indexOf(fold) + 1];
  let row = count - 1;
  if (!next) while (row > 0 && !news[row]) row--;
  const from = fold.to + 1;
  const to = next ? next.from - 1 : news[row];
  return to > from ? `Lines ${from}–${to}` : "Line " + from;
}

// Git takes the closest line that is not indented, and an import says nothing about the lines below it.
const hollow = /^(import|from|use|using|package|#include|require)\b/;
export const placeOf = (title: string) => (hollow.test(title) ? "" : title);

export function textOf({ raw, starts, kinds }: Parsed, row: number) {
  const end = raw.indexOf("\n", starts[row]);
  const text = raw.slice(starts[row] + 1, end < 0 ? raw.length : end);
  return kinds[row] === NOTE ? text.trim() : text;
}

// The changed lines of each block around a fold, for "stage hunk".
export function linesOf(parsed: Parsed, view: Arranged, fold: Fold) {
  const at = view.left.indexOf(-(view.folds.indexOf(fold) + 1));
  const found: number[] = [];
  for (let i = at + 1; i < view.length && view.left[i] >= 0; i++)
    for (const row of [view.left[i], view.right?.[i] ?? view.EMPTY])
      if (row !== view.EMPTY && (parsed.kinds[row] === ADD || parsed.kinds[row] === DEL))
        found.push(parsed.order[row]);
  return found;
}

export function marksOf(ranges: Range[], count: number) {
  const marks = new Uint8Array(count);
  for (const [from, to] of ranges) marks.fill(1, from, to);
  return marks;
}

export function rangesOf(marks: ArrayLike<number>) {
  const ranges: Range[] = [];
  for (let i = 0; i < marks.length; i++) {
    if (!marks[i]) continue;
    const from = i;
    while (i < marks.length && marks[i]) i++;
    ranges.push([from, i]);
  }
  return ranges;
}

// Where two versions of a line differ: everything but their common start and end.
export function changedPart(a: string, b: string): Range | null {
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && a[start] === b[start]) start++;
  let end = 0;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  // Lines with nothing in common are easier to read without marks.
  if (start + end < Math.max(a.length, b.length) * 0.15) return null;
  return [start, a.length - end];
}

const LIMIT = 5000;

// Every place where the text occurs, as row and columns.
export function search(parsed: Parsed, text: string): Hit[] {
  const { raw, starts, kinds, count } = parsed;
  if (!text || !count) return [];
  const pattern = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  const found: Hit[] = [];
  let row = 0;
  pattern.lastIndex = starts[0];
  for (let m: RegExpExecArray | null; found.length < LIMIT && (m = pattern.exec(raw)); ) {
    while (row + 1 < count && starts[row + 1] <= m.index) row++;
    const at = m.index - starts[row] - 1;
    if (kinds[row] <= DEL && at >= 0) found.push({ row, from: at, to: at + m[0].length });
  }
  return found;
}
