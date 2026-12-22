// Store offsets and line numbers. Only the visible slice becomes individual strings.
export const CONTEXT = 0,
  ADD = 1,
  DEL = 2,
  HUNK = 3,
  FILE = 4,
  NOTE = 5;

const quiet = /^(index |--- |\+\+\+ |new file|deleted file|similarity |diff )/;
const range = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)/;

function parse(raw, staged, many) {
  let lines = 1;
  for (let i = raw.indexOf("\n"); i !== -1; i = raw.indexOf("\n", i + 1))
    lines++;
  const starts = new Uint32Array(lines),
    kinds = new Uint8Array(lines),
    olds = new Uint32Array(lines),
    news = new Uint32Array(lines);
  const hunks = [],
    names = new Map();
  let count = 0,
    adds = 0,
    dels = 0,
    before = 0,
    after = 0,
    old = 0,
    now = 0,
    file = -1;
  function push(kind, start) {
    starts[count] = start;
    kinds[count] = kind;
    return count++;
  }
  for (let at = 0; at < raw.length; ) {
    let end = raw.indexOf("\n", at);
    if (end < 0) end = raw.length;
    const c = raw[at];
    // The counts in the hunk header decide what is content, so "--- x" can be a removed line.
    if (c === "\\") push(NOTE, at);
    else if (before > 0 || after > 0) {
      if (c === "+") {
        news[push(ADD, at)] = now++;
        after--;
        adds++;
      } else if (c === "-") {
        olds[push(DEL, at)] = old++;
        before--;
        dels++;
      } else {
        const i = push(CONTEXT, at);
        olds[i] = old++;
        news[i] = now++;
        before--;
        after--;
      }
    } else {
      const line = raw.slice(at, Math.min(end, at + 4096));
      const m = range.exec(line);
      if (m) {
        old = +m[1];
        before = +(m[2] ?? 1);
        now = +m[3];
        after = +(m[4] ?? 1);
        const row = push(HUNK, at);
        olds[row] = old;
        news[row] = now;
        // Both diffs of a partly staged file meet in the index, so its line sorts them together.
        hunks.push({ row, index: staged ? now : old });
      } else if (many && line.startsWith("diff ")) {
        file = push(FILE, at);
        names.set(file, line.replace(/^diff (--git a\/.* b\/|--cc )/, ""));
      } else if (many && line.startsWith("+++ b/"))
        names.set(file, line.slice(6).trimEnd());
      else if (line && !quiet.test(line)) push(NOTE, at);
    }
    at = end + 1;
  }
  return { raw, staged, starts, kinds, olds, news, names, hunks, count, adds, dels };
}

export function diffRows(sources, many = false) {
  const parsed = sources.map(({ raw, staged }) => parse(raw, staged, many));
  let parts = parsed.map((source) => ({ source, from: 0, to: source.count }));
  if (parsed.length > 1)
    parts = parsed
      .flatMap((source) =>
        source.hunks.map(({ row, index }, i) => ({
          source,
          index,
          from: row,
          to: source.hunks[i + 1]?.row ?? source.count,
        })),
      )
      .sort((a, b) => a.index - b.index);
  let length = 0;
  for (const part of parts) {
    part.base = length;
    length += part.to - part.from;
  }
  function find(i) {
    let low = 0,
      high = parts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (parts[middle].base <= i) low = middle;
      else high = middle - 1;
    }
    return [parts[low].source, parts[low].from + i - parts[low].base];
  }
  return {
    length,
    adds: parsed.reduce((n, p) => n + p.adds, 0),
    dels: parsed.reduce((n, p) => n + p.dels, 0),
    // The exact patch text, which Git checks again before applying it.
    hunkAt(i) {
      if (i < 0 || i >= length) return null;
      const [{ raw, starts, kinds }, row] = find(i);
      if (kinds[row] !== HUNK) return null;
      const next = raw.indexOf("\n@@ ", starts[row]);
      return raw.slice(starts[row], next < 0 ? raw.length : next + 1);
    },
    slice(from, to) {
      const result = [];
      for (let i = from; i < Math.min(to, length); i++) {
        const [source, row] = find(i);
        const { raw, starts, kinds, olds, news, names, staged } = source;
        const kind = kinds[row];
        const end = raw.indexOf("\n", starts[row]);
        let text = raw.slice(starts[row], end < 0 ? raw.length : end);
        if (kind === HUNK)
          text = range.exec(text)[5] || "Line " + (news[row] || olds[row]);
        else if (kind === FILE) text = names.get(row);
        else if (kind === NOTE) text = text.replace(/^\\ /, "");
        else text = text.slice(1);
        result.push({ kind, text, staged, old: olds[row], now: news[row] });
      }
      return result;
    },
  };
}
