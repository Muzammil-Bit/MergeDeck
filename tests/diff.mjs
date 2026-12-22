import assert from "node:assert/strict";
import {
  ADD,
  CONTEXT,
  DEL,
  FILE,
  HUNK,
  NOTE,
  diffRows,
} from "../src/desktop/diff.js";

const header = "diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n";
const one = "@@ -3,3 +3,3 @@ fn main\n keep\n--- old\n+++ new\n last\n";
const two = "@@ -20 +20,2 @@\n end\n+more\n\\ No newline at end of file\n";
const plain = diffRows([{ raw: header + one + two, staged: false }]);
// Git's file header is hidden. Removed lines that look like a header are not.
assert.deepEqual(
  plain.slice(0, 99).map((r) => [r.kind, r.old, r.now, r.text]),
  [
    [HUNK, 3, 3, "fn main"],
    [CONTEXT, 3, 3, "keep"],
    [DEL, 4, 0, "-- old"],
    [ADD, 0, 4, "++ new"],
    [CONTEXT, 5, 5, "last"],
    [HUNK, 20, 20, "Line 20"],
    [CONTEXT, 20, 20, "end"],
    [ADD, 0, 21, "more"],
    [NOTE, 0, 0, "No newline at end of file"],
  ],
);
assert.deepEqual([plain.adds, plain.dels, plain.length], [2, 1, 9]);
assert.equal(plain.hunkAt(0), one);
assert.equal(plain.hunkAt(5), two);
assert.equal(plain.hunkAt(1), null);
assert.equal(plain.hunkAt(99), null);

// Both halves of a partly staged file read as one, in file order.
const late = "@@ -40 +41 @@\n-a\n+b\n";
const early = "@@ -2 +2 @@\n-c\n+d\n";
const middle = "@@ -10 +10,2 @@\n e\n+f\n";
const both = diffRows([
  { raw: header + early + late, staged: false },
  { raw: header + middle, staged: true },
]);
assert.deepEqual(
  both
    .slice(0, 99)
    .filter((r) => r.kind === HUNK)
    .map((r) => [r.now, r.staged]),
  [
    [2, false],
    [10, true],
    [41, false],
  ],
);
assert.deepEqual([both.hunkAt(0), both.hunkAt(3), both.hunkAt(6)], [early, middle, late]);

// A commit can touch several files, each with its own heading.
const removed = "diff --git a/old name b/old name\ndeleted file mode 100644\n--- a/old name\n+++ /dev/null\n@@ -1 +0,0 @@\n-gone\n";
const image = "diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n";
const commit = diffRows([{ raw: header + one + removed + image, staged: false }], true);
assert.deepEqual(
  commit
    .slice(0, 99)
    .filter((r) => r.kind === FILE || r.kind === NOTE)
    .map((r) => r.text),
  ["x", "old name", "i.png", "Binary files a/i.png and b/i.png differ"],
);
assert.equal(diffRows([{ raw: "", staged: false }]).length, 0);

// Long diffs keep the right text and line numbers all the way down.
const long = diffRows([
  { raw: "@@ -1,99999 +1,100000 @@\n+🌲 二\n" + " a\n".repeat(99999), staged: false },
]);
assert.equal(long.length, 100001);
assert.equal(long.slice(1, 2)[0].text, "🌲 二");
assert.deepEqual(long.slice(99999, 200000), [
  { kind: CONTEXT, text: "a", staged: false, old: 99998, now: 99999 },
  { kind: CONTEXT, text: "a", staged: false, old: 99999, now: 100000 },
]);
console.log("Diff parsing passed");
