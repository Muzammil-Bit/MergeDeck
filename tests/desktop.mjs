import assert from "node:assert/strict";
import { boot, driver } from "./boot.mjs";

// The desktop app against a pretend Rust backend.
const paths = [];
const calls = [];
let projects = [];
let staged = false;
let events = {};
let ahead = 0;
let refuse = null;
const branches = {};
const first = "@@ -1 +1 @@\n-old\n+file-1\n";
const { window } = boot(null, async (cmd, args) => {
  calls.push([cmd, args]);
  switch (cmd) {
    case "repositories":
      return [...paths];
    case "projects":
      return projects;
    case "save_projects":
      projects = JSON.parse(JSON.stringify(args.projects));
      return;
    case "open_repository": {
      const id = paths.push(["/src/One", "/src/Two"][paths.length]) - 1;
      branches[id] = "trunk";
      return id;
    }
    case "sync_remote":
      if (refuse) throw refuse;
      assert.equal(args.branch, branches[args.id]);
      assert.equal(args.remote, "origin");
      if (args.action === "push") ahead = 0;
      return;
    case "branches":
      return ["trunk", "topic/search"];
    case "switch_branches":
      if (refuse) return refuse;
      for (const id of args.ids) branches[id] = args.branch;
      return [];
    case "watch":
      events[args.id] = args.events;
      return;
    case "unwatch":
      return;
    case "apply_hunk":
      assert.equal(args.file, "file-1");
      assert.equal(args.expected, first);
      staged = !args.staged;
      return;
    case "stage":
      assert.equal(args.file, "file-1");
      staged = args.staged;
      return;
    case "commit":
      assert.equal(args.message, "Example\n\nWhy it matters");
      assert.deepEqual([...args.expected], ["file-1"]);
      staged = false;
      return;
    case "status":
      return {
        branch: branches[args.id],
        count: args.id ? 0 : 1000,
        files: args.id
          ? []
          : Array.from({ length: 1000 }, (_, i) => ({
              name: "file-" + i,
              status: "M",
              staged: i === 1 && staged,
            })),
        unborn: false,
        upstream: "origin/" + branches[args.id],
        ahead: args.id ? 0 : ahead,
        behind: 0,
        remotes: ["origin"],
        fetched: null,
      };
    case "preview":
      return args.hash
        ? "diff --git a/z b/z\n--- a/z\n+++ b/z\n@@ -1 +1,2 @@\n a\n+committed\n"
        : `@@ -1 +1 @@\n-old\n+${args.file}\n@@ -10,10000 +10,10000 @@\n` +
            " line\n".repeat(10000);
    case "history":
      return [
        { hash: "a".repeat(40), title: "First commit", time: "yesterday" },
      ];
    default:
      throw Error(cmd);
  }
});
const { $, $$, until, type, press, byText } = driver(window);
const count = (name) => calls.filter(([cmd]) => cmd === name).length;
const last = (name) => calls.findLast(([cmd]) => cmd === name)[1];
const code = () => $(".code")?.textContent ?? "";
const branch = (i = 0) => $$(".repo .branch")[i]?.textContent;
const segment = () => $(".branches b").textContent;
const check = (name) => $(`input[aria-label="Include ${name}"]`);

await until(() => $(".welcome .sample"));
$(".welcome .sample").click();
await until(() => $(".exit-sample"));
await until(() => $(".line"));
assert.deepEqual(
  calls.map(([cmd]) => cmd),
  ["repositories", "projects"],
  "The sample never reaches the backend",
);
$(".exit-sample").click();
await until(() => $(".welcome .primary"));
press("o", { ctrlKey: true }, window);
await until(() => code().includes("file-0"));
assert.equal(segment(), "trunk");
assert.equal($(".repos"), null, "One repository needs no list");

// Only what is visible is in the document.
assert.ok($$(".line").length < 60);
assert.ok($$(".file").length < 60);

// Switching branches.
press("b", { metaKey: true });
await until(() => $(".popup .option"));
byText(".popup .option", "topic/search").click();
await until(() => segment() === "topic/search" && !$(".popup"));
assert.deepEqual({ ...last("switch_branches"), ids: [...last("switch_branches").ids] }, {
  ids: [0],
  branch: "topic/search",
  create: false,
});

// A change made outside of Relay.
branches[0] = "external-change";
const reads = count("preview");
events[0].onmessage();
await until(
  () => segment() === "external-change" && count("preview") > reads,
);

// Reading a file again uses the cache until the repository changes.
$('.file[title="file-1"]').click();
await until(() => code().includes("file-1"));
const before = count("preview");
$('.file[title="file-0"]').click();
await until(() => code().includes("file-0"));
$('.file[title="file-1"]').click();
await until(() => code().includes("file-1"));
assert.equal(count("preview"), before);
events[0].onmessage();
await until(() => count("preview") > before);

// Hunks and files.
const hunk = () => $(".hunk button");
await until(() => !hunk().ariaDisabled && !hunk().getAttribute("aria-disabled"));
assert.ok($(".commit .primary").disabled);
hunk().click();
await until(() => hunk()?.textContent === "Unstage hunk" && !hunk().hasAttribute("aria-disabled"));
hunk().click();
await until(() => hunk()?.textContent === "Stage hunk" && !hunk().hasAttribute("aria-disabled"));
check("file-1").click();
await until(() => check("file-1").checked && !check("file-1").hasAttribute("aria-disabled"));
assert.match($(".commit .primary").textContent, /Commit 1 file to external-change/);
type($(".commit input"), "Example");
type($(".commit textarea"), "Why it matters");
await until(() => !$(".commit .primary").disabled);
$(".commit .primary").click();
await until(
  () =>
    count("commit") === 1 &&
    $(".commit input").value === "" &&
    !check("file-1").checked,
);

// History is only read once it is opened.
assert.equal(count("history"), 0);
$$(".tabs button")[1].click();
await until(() => code().includes("committed"));
assert.match(code(), /^z/);
$$(".tabs button")[0].click();

// Pushing happens on request, and a failure is shown with Git's own words.
assert.equal(count("sync_remote"), 0);
ahead = 2;
events[0].onmessage();
await until(() => $(".sync b").textContent === "Push origin");
assert.match($(".sync small").textContent, /2 commits to push/);
refuse = Error("rejected by remote");
$(".sync button").click();
await until(() => $('.notice[role="alert"]')?.textContent.includes("One: Error: rejected by remote"));
refuse = null;
await until(() => $(".sync b").textContent === "Push origin");
$(".sync button").click();
await until(() => $(".sync b").textContent === "Fetch origin");
assert.equal(last("sync_remote").action, "push");
await until(() => !$(".notice"));

// A project shows its repositories and their branches together.
press("o", { metaKey: true });
await until(() => $(".project b").textContent === "Two");
await until(() => count("unwatch") === 1);
press("p", { metaKey: true });
await until(() => $(".popup .option"));
byText(".popup .option", "New project").click();
await until(() => $('[aria-label="Project name"]'));
assert.ok($(".popup .primary").disabled);
type($('[aria-label="Project name"]'), "Pair");
for (const box of $$(".pick input")) box.click();
await until(() => !$(".popup .primary").disabled);
$(".popup .primary").click();
await until(() => branch(1) === "trunk" && branch(0) === "external-change");
assert.deepEqual(projects, [{ id: 0, name: "Pair", repos: [0, 1] }]);

// Both repositories stay live, also the one that is not selected.
branches[1] = "side";
events[1].onmessage();
await until(() => branch(1) === "side");

// Fetching reaches every repository of the project.
const synced = count("sync_remote");
byText(".sync b", "Fetch all 2 repositories").closest("button").click();
await until(() => count("sync_remote") === synced + 2);

// A switch that one repository cannot do names it and changes nothing.
refuse = [{ id: 1, reason: "Uncommitted changes would be overwritten." }];
press("b", { metaKey: true });
await until(() => $(".link"));
assert.equal($(".link").textContent, "Switch both");
byText(".line-option", "topic/search").querySelector(".link").click();
await until(() => $('.popup [role="alert"]'));
assert.match($('.popup [role="alert"]').textContent, /No branches were switched.*Two: Uncommitted/);
assert.deepEqual([branch(0), branch(1)], ["external-change", "side"]);
refuse = null;
byText(".line-option", "topic/search").querySelector(".link").click();
await until(() => branch(0) === "topic/search" && branch(1) === "topic/search");
await until(() => !$(".popup"));

// The session is remembered.
await until(() => window.localStorage.getItem("relay.session.v2")?.includes('"project":0'));
const session = window.localStorage.getItem("relay.session.v2");
window.close();

async function reopen(saved, repositories, list, status = {}) {
  const w = boot({ "relay.session.v2": saved }, async (cmd, args) => {
    if (cmd === "repositories") return repositories;
    if (cmd === "projects") {
      if (list instanceof Error) throw list;
      return list;
    }
    if (cmd === "open_repository") throw Error("Git rev-parse failed in /x");
    if (cmd === "status") {
      if (status[args.id]) throw status[args.id];
      return { branch: "trunk", files: [], count: 0, unborn: false, upstream: null, ahead: 0, behind: 0, remotes: [], fetched: null };
    }
  }).window;
  return { w, ...driver(w) };
}
const [back, gaps, damaged] = await Promise.all([
  reopen(session, ["/src/One", "/src/Two"], projects, { 0: "Folder is gone" }),
  // Removed repositories leave empty slots. The others keep their IDs.
  reopen("not json", [null, "/src/One"], []),
  reopen(null, ["/src/One"], Error("Cannot read projects")),
]);
await back.until(() => back.$$(".repo").length === 2);
assert.equal(back.$(".project b").textContent, "Pair");
await back.until(() => /Can't read repository/.test(back.$(".repo").textContent));
assert.match(back.$(".pane").textContent, /Folder is gone/);
back.press("2", { metaKey: true });
await back.until(() => /Two has nothing to commit/.test(back.$(".pane").textContent));
await gaps.until(() => gaps.$(".pane")?.textContent.includes("One has nothing"));
assert.equal(gaps.$(".sync b").textContent, "No remote");
gaps.press("o", { metaKey: true });
await gaps.until(() => gaps.$(".notice"));
assert.match(gaps.$(".notice").textContent, /inside an existing Git repository/);
await damaged.until(() => damaged.$('.welcome [role="alert"]'));
assert.match(damaged.$(".welcome").textContent, /Cannot read projects/);
for (const { w } of [back, gaps, damaged]) w.close();
console.log("Desktop interactions passed");
