import assert from "node:assert/strict";
import { boot } from "./boot.mjs";

const paths = [];
const calls = [];
const { window } = boot(null, async (cmd, args) => {
  calls.push(cmd);
  switch (cmd) {
    case "repositories":
      return [...paths];
    case "open_repository":
      return paths.push(paths.length ? "/src/Two" : "/src/One") - 1;
    case "status":
      return {
        branch: "trunk",
        files: Array.from({ length: 1000 }, (_, i) => ({
          name: "file-" + i,
          status: "M",
        })),
      };
    case "preview":
      return args.hash
        ? "+committed"
        : "+" + args.file + "\n" + " line\n".repeat(10000);
    case "history":
      return [
        { hash: "a".repeat(40), title: "First commit", time: "yesterday" },
      ];
    default:
      throw Error(cmd);
  }
});
const $ = (s) => window.document.querySelector(s);
async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(String(check));
}
await until(() => $(".welcome button"));
$(".welcome button").click();
await until(() => $(".native-code")?.textContent.includes("+file-0"));
assert.equal($(".repo-branch").textContent, "trunk");
assert.equal($(".commit"), null);
assert.ok(window.document.querySelectorAll(".line").length < 50);
assert.ok(window.document.querySelectorAll(".file").length < 50);
$('.file button[title="file-1"]').click();
await until(() => $(".native-code")?.textContent.includes("+file-1"));
assert.ok(!calls.includes("history"));
window.document.querySelectorAll('[role="tab"]')[1].click();
await until(() => $(".native-code")?.textContent.includes("+committed"));
$('[aria-label="Open repository"]').click();
await until(() => $(".open-folder"));
$(".open-folder").click();
await until(() => $(".repohead h2")?.textContent === "Two");
assert.equal(window.document.querySelectorAll(".repo").length, 2);
window.close();
console.log("Desktop interactions passed");
