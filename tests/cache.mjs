import assert from "node:assert/strict";
import { RepositoryCache } from "../src/desktop/cache.js";

const cache = new RepositoryCache(1024, 2);
cache.put("1:a", "first");
cache.put("2:b", "second");
assert.equal(cache.get("1:a"), "first");
cache.put("1:c", "third");
assert.equal(cache.get("2:b"), undefined);
cache.put("1:a", "x".repeat(600));
assert.equal(cache.get("1:a"), undefined);
cache.put("11:c", "other");
cache.invalidate(1);
assert.equal(cache.get("1:c"), undefined);
assert.equal(cache.get("11:c"), "other");
cache.put("2:x", "x".repeat(300));
assert.equal(cache.get("11:c"), undefined);
console.log("Cache bounds and invalidation passed");

import { diffRows } from "../src/desktop/diff.js";
for (const raw of [
  "",
  "\n",
  "one\ntwo",
  "one\n\n",
  "+🌲\n-二\n",
  "a\n".repeat(100000),
]) {
  const expected = raw.split("\n");
  if (!expected.at(-1)) expected.pop();
  const rows = diffRows(raw);
  assert.equal(rows.length, expected.length);
  for (const start of [0, 1, 99990])
    assert.deepEqual(
      rows.slice(start, start + 20),
      expected.slice(start, start + 20),
    );
}
