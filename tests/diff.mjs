import assert from "node:assert/strict";
import {
  ADD,
  CONTEXT,
  DEL,
  NOTE,
  arrange,
  changedPart,
  facts,
  linesOf,
  marksOf,
  parse,
  placeOf,
  pointerSizes,
  sizeChange,
  sizeOf,
  rangesOf,
  reach,
  search,
  textOf,
} from "../src/diff/model.ts";
import { languageOf, pieces, tokenize } from "../src/diff/highlight.ts";

const header = "diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n";
const one = "@@ -3,3 +3,3 @@ fn main\n keep\n--- old\n+++ new\n last\n";
const two = "@@ -20 +20,2 @@\n end\n+more\n\\ No newline at end of file\n";
const plain = parse(header + one + two);
const rows = (parsed) =>
  Array.from({ length: parsed.count }, (_, i) => [parsed.kinds[i], parsed.olds[i], parsed.news[i], textOf(parsed, i)]);
// Git's file header is no row. Removed lines that look like a header are.
assert.deepEqual(rows(plain).filter(([kind]) => kind !== 3), [
  [CONTEXT, 3, 3, "keep"],
  [DEL, 4, 0, "-- old"],
  [ADD, 0, 4, "++ new"],
  [CONTEXT, 5, 5, "last"],
  [CONTEXT, 20, 20, "end"],
  [ADD, 0, 21, "more"],
  [NOTE, 0, 0, "No newline at end of file"],
]);
assert.deepEqual([plain.adds, plain.dels, plain.hunks.length], [2, 1, 2]);
assert.deepEqual([plain.pairs[2], plain.pairs[3], plain.pairs[1]], [3, 2, -1]);

// Hidden parts become one row, and a hunk knows its lines.
const view = arrange(plain);
assert.deepEqual(
  view.folds.map((f) => [f.from, f.to, f.title, f.hunk]),
  [
    [1, 2, "fn main", 0],
    [6, 19, "", 1],
  ],
);
assert.deepEqual(view.folds.map((f) => linesOf(plain, view, f)), [[0, 1], [2]]);
assert.deepEqual(view.folds.map((f) => reach(plain, view, f)), ["Lines 3–5", "Lines 20–21"]);
assert.deepEqual(["import Foundation", "func use()"].map(placeOf), ["", "func use()"]);
const split = arrange(plain, { split: true });
assert.equal(split.left.length, split.right.length);
assert.deepEqual(split.folds.map((f) => linesOf(plain, split, f).sort()), [[0, 1], [2]]);
// The removed and the added line stand next to each other.
const side = split.left.indexOf(2);
assert.equal(split.right[side], 3);

// A whole file folds what did not change, and opens on request.
const body = Array.from({ length: 100 }, (_, i) => (i === 49 ? "-was\n+is\n" : " line " + (i + 1) + "\n")).join("");
const whole = parse(header + "@@ -1,100 +1,100 @@\n" + body);
const folded = arrange(whole, { full: true });
assert.deepEqual(folded.folds.map((f) => [f.from, f.to]), [[1, 46], [54, 100]]);
assert.equal(folded.length, 2 + 8);
assert.equal(arrange(whole, { full: true, open: [[40, 46]] }).length, 2 + 8 + 7);
const opened = arrange(whole, { full: true, open: [[1, Infinity]] });
assert.equal(opened.length, 1 + 101);

// Picked lines travel as ranges.
assert.deepEqual(rangesOf(marksOf([[0, 2], [4, 5]], 6)), [[0, 2], [4, 5]]);
assert.deepEqual(rangesOf(new Uint8Array(3)), []);

// Only the part that differs is marked.
assert.deepEqual(changedPart("const a = 1;", "const a = 25;"), [10, 11]);
assert.equal(changedPart("abc", "xyz"), null);

// Search ignores file headers, the sign column and case.
assert.deepEqual(search(plain, "NEW"), [{ row: 3, from: 3, to: 6 }]);
assert.equal(search(plain, "(").length, 0);

// Facts about the file itself.
assert.deepEqual(facts(["rename from a b", "old mode 100644", "new mode 100755"]), {
  binary: false,
  from: "a b",
  mode: "Changed from normal to executable file",
  created: false,
  deleted: false,
});
assert.ok(facts(["Binary files a/i.png and b/i.png differ"]).binary);
assert.equal(parse("").count, 0);

// Sizes of files without lines.
assert.deepEqual([0, 1023, 1536].map(sizeOf), ["0 bytes", "1023 bytes", "1.5 KB"]);
assert.equal(sizeChange(5, 5), "5 bytes → 5 bytes");
assert.equal(sizeChange(5, 9), "5 bytes → 9 bytes (+4 bytes)");
assert.equal(sizeChange(4096, 2048), "4.0 KB → 2.0 KB (−2.0 KB)");
assert.deepEqual([sizeChange(null, 5), sizeChange(5, null)], ["5 bytes", "5 bytes"]);
const pointer = "@@ -1,3 +1,3 @@\n version https://git-lfs.github.com/spec/v1\n-oid sha256:a\n-size 10\n+oid sha256:b\n+size 20\n";
assert.deepEqual(pointerSizes(pointer), [10, 20]);
assert.equal(pointerSizes("+size 20\n"), undefined);

// Highlighting never changes the text, and comments can span lines.
const js = languageOf("a.ts");
const line = 'const a = "x"; // done';
const { tokens } = tokenize(line, js, "");
assert.equal(pieces(line, tokens, [[6, 7, "changed"]]).map(([text]) => text).join(""), line);
assert.ok(tokenize("/* open", js, "").state);
assert.ok(!tokenize("still */ const b", js, tokenize("/* open", js, "").state).state);
assert.ok(!languageOf("notes.unknown"));

// Long diffs keep the right text and line numbers all the way down, quickly.
const long = "@@ -1,199999 +1,200000 @@\n+🌲 二\n" + " a\n".repeat(199999);
const started = performance.now();
const big = parse(long);
const shown = arrange(big);
const took = performance.now() - started;
assert.equal(shown.length, 200002);
assert.equal(textOf(big, 1), "🌲 二");
assert.deepEqual([big.olds[200000], big.news[200000]], [199999, 200000]);
assert.ok(took < 500, `Parsing took ${Math.round(took)} ms`);
console.log(`Diff parsing passed (200,000 lines in ${Math.round(took)} ms)`);
