import assert from "node:assert/strict";
import { RepositoryCache } from "../src/data/cache.ts";
import { homely, joinPath, onGitHub, pathIn, problem, webAddress } from "../src/data/repo.ts";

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

assert.equal(pathIn("C:\\code\\app", "src/a.ts"), "C:\\code\\app\\src\\a.ts");
assert.equal(pathIn("/code/a\\b", "src/a.ts"), "/code/a\\b/src/a.ts");
assert.equal(joinPath("C:\\code\\", "app"), "C:\\code\\app");
assert.equal(homely("C:\\Users\\me\\app"), "~\\app");
assert.deepEqual(problem("[hook] lint failed"), { code: "hook", text: "lint failed" });
assert.deepEqual(problem(new Error("[auth] No")), { code: "auth", text: "No" });
// Git's own words can start with a bracket, too.
assert.deepEqual(problem("[rejected] main"), { code: null, text: "[rejected] main" });

// Every way to write the address of a repository leads to the same page.
const at = (url) => ({ status: { remotes: [{ name: "origin", url }] } });
for (const url of [
  "https://org@dev.azure.com/org/My%20Project/_git/app",
  "git@ssh.dev.azure.com:v3/org/My%20Project/app",
  "https://org.visualstudio.com/My%20Project/_git/app",
  "https://org.visualstudio.com/DefaultCollection/My%20Project/_git/app",
  "org@vs-ssh.visualstudio.com:v3/org/My%20Project/app",
]) {
  assert.equal(webAddress(at(url), { branch: "a/b" }), "https://dev.azure.com/org/My%20Project/_git/app?version=GBa%2Fb");
  assert.equal(onGitHub(at(url)), false);
}
assert.equal(webAddress(at("git@github.com:a/b.git"), { commit: "c1" }), "https://github.com/a/b/commit/c1");
assert.ok(onGitHub(at("git@github.com:a/b.git")) && onGitHub(at("https://github.com/a/b")));
console.log("Web addresses passed");
