import assert from "node:assert/strict";
import { boot } from "./boot.mjs";

const paths = [];
const calls = [];
let staged = false;
let events;
let branch = "trunk";
const { window } = boot(null, async (cmd, args) => {
  calls.push(cmd);
  switch (cmd) {
    case "repositories":
      return [...paths];
    case "open_repository":
      return paths.push(paths.length ? "/src/Two" : "/src/One") - 1;
    case "remotes":
      return ["origin"];
    case "sync_remote":
      assert.equal(args.branch, branch);
      assert.equal(args.remote, "origin");
      assert.equal(args.action, "fetch");
      return;
    case "branches":
      return [branch, "topic/search"];
    case "switch_branch":
      branch = args.branch;
      return;
    case "watch":
      events = args.events;
      return;
    case "unwatch":
      return;
    case "apply_hunk":
      assert.equal(args.file, "file-1");
      assert.equal(args.expected, "@@ -1 +1 @@\n-old\n+file-1\n");
      staged = !args.staged;
      return;
    case "stage":
      assert.equal(args.file, "file-1");
      staged = args.staged;
      return;
    case "commit":
      assert.equal(args.message, "Example");
      assert.deepEqual([...args.expected], ["file-1"]);
      staged = false;
      return;
    case "status":
      return {
        branch,
        count: 1000,
        files: Array.from({ length: 1000 }, (_, i) => ({
          name: "file-" + i,
          status: "M",
          staged: i === 1 && staged,
        })),
      };
    case "preview":
      return args.hash
        ? "+committed"
        : "@@ -1 +1 @@\n-old\n+" +
            args.file +
            "\n@@ -10 +10 @@\n" +
            " line\n".repeat(10000);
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
await until(() => $(".welcome .sample"));
$(".welcome .sample").click();
await until(() => $(".exit-sample"));
assert.deepEqual(calls, ["repositories"]);
$(".exit-sample").click();
await until(() => $(".welcome .primary"));
window.dispatchEvent(
  new window.KeyboardEvent("keydown", { key: "o", ctrlKey: true }),
);
await until(() => $(".native-code")?.textContent.includes("+file-0"));
assert.equal($(".repo-branch").textContent, "trunk");
window.document.documentElement.classList.add("mac-titlebar");
for (let i = 0; i < 2; i++) {
  $('[aria-label="Hide sidebar"]').click();
  await until(() => $('header[data-sidebar="closed"]'));
  assert.equal(window.getComputedStyle($("header")).paddingLeft, "86px");
  $('[aria-label="Show sidebar"]').click();
  await until(() => $('header[data-sidebar="open"]'));
  assert.equal(window.getComputedStyle($("header")).paddingLeft, "18px");
  assert.equal(window.getComputedStyle($(".brand")).paddingLeft, "86px");
}
$('[aria-label="Switch branch for One"]').click();
await until(() => $(".branch-list button:not(:disabled)"));
$(".branch-list button:not(:disabled)").click();
await until(() => $(".repo-branch").textContent === "topic/search");
$('[aria-label="Remotes for One"]').click();
await until(() => $(".remote-panel button"));
$(".remote-panel button:last-child").click();
await until(() => $(".remote-confirm"));
assert.ok(!calls.includes("sync_remote"));
$(".remote-confirm button").click();
await until(() => !$(".remote-confirm"));
$(".remote-panel button").click();
await until(() => calls.includes("sync_remote") && !$(".remote-panel"));
branch = "external-change";
events.onmessage();
await until(() => $(".repo-branch").textContent === branch);
assert.ok($(".commit button").disabled);
assert.ok(window.document.querySelectorAll(".line").length < 50);
assert.ok(window.document.querySelectorAll(".file").length < 50);
$('.file button[title="file-1"]').click();
await until(() => $(".native-code")?.textContent.includes("+file-1"));
const previews = () => calls.filter((name) => name === "preview").length;
const before = previews();
$('.file button[title="file-0"]').click();
await until(() => $(".native-code")?.textContent.includes("+file-0"));
$('.file button[title="file-1"]').click();
await until(() => $(".native-code")?.textContent.includes("+file-1"));
assert.equal(previews(), before);
events.onmessage();
await until(
  () => previews() > before && !$('[aria-label="Stage file-1"]').disabled,
);
$(".hunk-action").click();
await until(
  () =>
    $(".hunk-action")?.textContent === "Unstage hunk" &&
    !$(".hunk-action").disabled,
);
$(".hunk-action").click();
await until(
  () =>
    $(".hunk-action")?.textContent === "Stage hunk" &&
    !$(".hunk-action").disabled,
);
$('[aria-label="Stage file-1"]').click();
await until(() => $('[aria-label="Unstage file-1"]'));
const input = $(".commit input");
Object.getOwnPropertyDescriptor(
  window.HTMLInputElement.prototype,
  "value",
).set.call(input, "Example");
input.dispatchEvent(new window.Event("input", { bubbles: true }));
await until(() => !$(".commit button").disabled);
$(".commit button").click();
await until(
  () =>
    calls.includes("commit") &&
    $(".commit input").value === "" &&
    $('[aria-label="Stage file-1"]'),
);
assert.ok(!calls.includes("history"));
window.document.querySelectorAll('[role="tab"]')[1].click();
await until(() => $(".native-code")?.textContent.includes("+committed"));
$('[aria-label="Open repository"]').click();
await until(() => $(".open-folder"));
$(".open-folder").click();
await until(() => $(".repohead h2")?.textContent === "Two");
assert.equal(window.document.querySelectorAll(".repo").length, 2);
await until(() => calls.includes("unwatch"));
window.close();
const restored = boot(null, async (cmd, args) => {
  if (cmd === "repositories") return [null, "/src/One"];
  if (cmd === "open_repository") throw Error("Invalid folder");
  if (cmd === "status") {
    assert.equal(args.id, 1);
    return { branch: "trunk", files: [], count: 0 };
  }
}).window;
for (let n = 0; n < 60 && !restored.document.querySelector(".repohead"); n++)
  await new Promise((resolve) => setTimeout(resolve, 20));
assert.ok(restored.document.querySelector(".repohead"));
assert.equal(restored.document.querySelectorAll(".repo").length, 1);
assert.equal(restored.document.querySelector(".welcome"), null);
restored.document.dispatchEvent(
  new restored.KeyboardEvent("keydown", { key: "o", metaKey: true }),
);
for (
  let n = 0;
  n < 60 && !restored.document.querySelector(".finder [role=alert]");
  n++
)
  await new Promise((resolve) => setTimeout(resolve, 20));
assert.match(
  restored.document.querySelector(".finder [role=alert]").textContent,
  /Invalid folder/,
);
restored.close();
console.log("Desktop interactions passed");
