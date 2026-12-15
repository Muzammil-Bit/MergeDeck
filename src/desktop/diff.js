// Store one offset per line. Only the visible slice becomes individual strings.
export function diffRows(raw) {
  let count = raw.length && !raw.endsWith("\n") ? 1 : 0;
  for (let i = raw.indexOf("\n"); i !== -1; i = raw.indexOf("\n", i + 1))
    count++;
  const starts = new Uint32Array(count);
  for (let i = 1; i < count; i++)
    starts[i] = raw.indexOf("\n", starts[i - 1]) + 1;
  return {
    length: count,
    hunkAt(line) {
      const start = starts[line];
      if (start === undefined || !raw.startsWith("@@ ", start)) return null;
      const next = raw.indexOf("\n@@ ", start);
      return raw.slice(start, next < 0 ? raw.length : next + 1);
    },
    slice(from, to) {
      const result = [];
      for (let i = from; i < Math.min(to, count); i++) {
        const end =
          i + 1 < count
            ? starts[i + 1] - 1
            : raw.length - Number(raw.endsWith("\n"));
        result.push(raw.slice(starts[i], end));
      }
      return result;
    },
  };
}
