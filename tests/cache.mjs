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
