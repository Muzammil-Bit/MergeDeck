import assert from "node:assert/strict";
import { boot, driver } from "./boot.mjs";

// The desktop app against a pretend Rust backend.
const paths = [];
const calls = [];
let projects = [];
// What the folder dialog answers when it allows several.
let chosen = [];
let settings = null;
// Staged lines of file-1, as ranges of positions among its changed lines.
let lines = [];
let events = {};
let ahead = 0;
let refuse = null;
// Holds a switch back until the test lets it finish.
let hold = null;
let hook = false;
// Holds a clone back so its progress can be looked at.
let cloning = null;
// Tells the app what Git says about the clone.
let says;
let progressHandler;
const branches = {};
const plain = (value) => JSON.parse(JSON.stringify(value));
const statusOf = (branch, files = [], more = {}) => ({
  head: "f".repeat(40),
  branch,
  detached: false,
  files,
  unborn: false,
  rewritten: false,
  upstream: "origin/" + branch,
  ahead: 0,
  behind: 0,
  remotes: [{ name: "origin", url: "https://github.com/team/one.git" }],
  fetched: null,
  operation: null,
  last: null,
  stashes: 0,
  ...more,
});
const hashOf = (i) => String(i).padStart(40, "a");
function answer(cmd, args) {
  switch (cmd) {
    case "load":
      return { repos: paths.map((path) => path && { path, missing: false }), projects, settings };
    case "saveSettings":
      settings = plain(args.settings);
      return null;
    case "identity":
      return { name: "Sam", email: "a@example.invalid", defaultBranch: "main" };
    case "tools":
      return { editors: ["Zed"], terminals: [] };
    case "saveIdentity":
      if (!args.identity.email) throw "Git refused the email.";
      return null;
    case "saveProjects":
      projects = plain(args.projects);
      return null;
    case "folders": {
      if (args.typed === "/none/") throw "This folder does not exist.";
      const folders = args.typed === "/src/" ? ["One", "Two", "Three", "plain", ".hidden"] : ["src"];
      return { path: args.typed.slice(0, -1), parent: "/", repo: false, folders: folders.map((name) => ({ name, repo: /^[A-Z]/.test(name) })) };
    }
    case "addRepository": {
      if (args.path.includes("plain")) throw "[plain] Choose a folder inside an existing Git repository.";
      if (paths.includes(args.path)) return paths.indexOf(args.path);
      const id = paths.push(args.path) - 1;
      branches[id] = "trunk";
      return id;
    }
    case "clone":
      branches[paths.length] = "trunk";
      return paths.push(args.path) - 1;
    case "removeRepository":
      paths[args.id] = null;
      return null;
    case "sync":
      if (refuse) throw refuse;
      assert.equal(args.branch, branches[args.id]);
      assert.equal(args.remote, "origin");
      if (args.action === "push") ahead = 0;
      return null;
    case "branches":
      return { main: "trunk", list: ["trunk", "topic/search"].map((name) => ({ name, time: 1700000000 })) };
    case "switch":
      if (refuse) return refuse;
      for (const id of args.ids) branches[id] = args.to.branch;
      return [];
    case "stageLines":
      assert.deepEqual([args.file, args.tag], ["file-1", "tag"]);
      lines = plain(args.lines);
      return null;
    case "stage":
      assert.deepEqual(plain(args.files), ["file-1"]);
      lines = args.staged ? [[0, 2]] : [];
      return null;
    case "commit":
      assert.equal(args.message, "Example\n\nWhy it matters");
      assert.deepEqual(plain(args.expected), ["file-1"]);
      if (hook && !args.options.skipHooks) throw "[hook] lint failed";
      lines = [];
      return null;
    case "status":
      return statusOf(
        branches[args.id],
        args.id
          ? []
          : Array.from({ length: 1000 }, (_, i) => ({
              name: "file-" + i,
              code: "M",
              staged: i === 1 && lines.length > 0,
              unstaged: i !== 1 || String(lines) !== "0,2",
            })),
        { ahead: args.id ? 0 : ahead },
      );
    case "diff":
      return {
        raw: `@@ -1 +1 @@\n-old\n+${args.file.name}\n@@ -10,10000 +10,10000 @@\n` + " line\n".repeat(10000),
        tag: "tag",
        staged: args.file.staged && !args.file.unstaged ? [[0, 2]] : args.file.name === "file-1" ? lines : [],
      };
    case "history":
      // Two pages, the second one shorter.
      return {
        commits: Array.from({ length: args.skip ? 40 : 100 }, (_, i) => ({
          hash: hashOf(args.skip + i),
          title: "Commit " + (args.skip + i),
          time: 1700000000 - i,
          author: "Sam",
          email: "Sam@example.invalid",
          parents: 1,
          tags: args.skip + i ? [] : ["v1"],
        })),
        local: [hashOf(0)],
        more: !args.skip,
      };
    case "details":
      return {
        message: "Commit\n\nThe reason",
        committer: "Sam",
        email: "",
        time: 1700000000,
        files: [{ name: "z", code: "M", adds: 1, dels: 0, base: "b", to: args.to }],
      };
    case "between":
      return { raw: "diff --git a/z b/z\n--- a/z\n+++ b/z\n@@ -1 +1,2 @@\n a\n+committed\n", tag: "", staged: [] };
    default:
      throw Error(cmd);
  }
}
const { window } = boot(null, async (command, params) => {
  if (command === "watch") events[params.id] = params.events;
  if (command === "pick_folders") return chosen;
  const [cmd, args] = command === "call" ? [params.call.cmd, params.call.args] : [command, params];
  calls.push([cmd, args]);
  if (cmd === "switch" && hold) await hold;
  if (command === "plugin:event|listen" && params.event === "progress") progressHandler = params.handler;
  if (cmd === "clone" && cloning) {
    says = (line) => window.callbacks[progressHandler]({ event: "progress", id: 1, payload: [params.key, line] });
    await cloning;
  }
  if (command !== "call") return 1;
  // Rust answers with JSON, so nothing is shared between both sides.
  return plain(answer(cmd, args));
});
const { $, $$, until, type, press, byText } = driver(window);
const count = (name) => calls.filter(([cmd]) => cmd === name).length;
const last = (name) => calls.findLast(([cmd]) => cmd === name)[1];
const code = () => $(".code")?.textContent ?? "";
const branch = (i = 0) => $$("[data-repo] button")[i]?.title.split("\n")[1];
const segment = () => $(".branches b").textContent;
const check = (name) => $(`input[aria-label="Include ${name}"]`);
const scroll = (box, top) => {
  box.scrollTop = top;
  box.dispatchEvent(new window.Event("scroll"));
};

await until(() => $(".welcome .sample"));
$(".welcome .sample").click();
await until(() => $(".exit-sample"));
await until(() => $(".line"));
// The sample can't compare branches, so it doesn't offer to.
byText(".tabs button", "History").click();
await until(() => $(".entry"));
$(".segment.branch-name").click();
const another = () => $$(".line-option").find((line) => !line.querySelector(".current"))?.querySelector(".more");
await until(another);
another().click();
await until(() => byText('[role="menuitem"]', "Compare"));
assert.equal(byText('[role="menuitem"]', "Compare").getAttribute("aria-disabled"), "true");
assert.deepEqual(calls.map(([cmd]) => cmd).filter((cmd) => !/^plugin:/.test(cmd)), ["load"], "The sample never reaches the backend");
$(".exit-sample").click();
await until(() => $(".welcome .primary"));
press("o", { ctrlKey: true }, window);
// Repositories are found by typing. Enter opens a folder, and adds a repository.
await until(() => byText(".adding .option", "src"));
const folders = () => $$(".adding .option b").map((name) => name.textContent);
const find = async (text, first) => {
  type($(".adding input"), text);
  await until(() => folders()[0] === first);
  press("Enter", {}, $(".adding input"));
};
type($(".adding input"), "/none/");
await until(() => $(".adding").textContent.includes("does not exist"));
await find("/sr", "src");
await until(() => $(".adding input").value === "/src/" && folders().length === 4);
assert.deepEqual(folders(), ["One", "Two", "Three", "plain"], "Repositories come first, hidden folders only when asked for");
// An address is something to clone.
await find("https://example.invalid/team/app.git", "Clone app…");
await until(() => byText(".dialog-title", "Clone a repository"));
assert.equal($(".dialog input").value, "https://example.invalid/team/app.git");
press("Escape", {}, $(".dialog input"));
await until(() => !$(".dialog"));
press("o", { ctrlKey: true }, window);
await until(() => $(".adding"));
await find("/src/one", "One");
await until(() => code().includes("file-0"));
assert.equal(segment(), "trunk");
assert.equal($(".repos"), null, "One repository needs no list");

// Only what is visible is in the document.
assert.ok($$(".line").length < 60);
assert.ok($$(".file").length < 60);

// The menu bar hears about every command once, and not again without a change.
await until(() => count("set_menu") === 1);
assert.ok(last("set_menu").menus.some((m) => m.text === "Branch"));

// Everything that opens the editor names it. The palette still finds it by what it is.
const menuText = (id) => last("set_menu").menus.flatMap((m) => m.items).find((item) => item.id === id).text;
await until(() => menuText("editor") === "Open in Zed");
assert.equal(menuText("openFile"), "Open Selected File in Zed");
press("k", { metaKey: true });
await until(() => $(".palette .finder input"));
type($(".palette .finder input"), "editor");
await until(() => byText(".palette .option", "Open in Zed"));
press("Escape", {}, $(".palette .finder input"));
await until(() => !$(".palette"));

// Switching branches.
press("b", { metaKey: true });
await until(() => $(".popup .option"));
byText(".popup .option", "topic/search").click();
// Uncommitted changes can stay on this branch, which comes first, or come along.
const bring = async () => {
  await until(() => $(".dialog .choice"));
  assert.match($(".dialog .choice label").textContent, /^Leave my changes on /);
  assert.ok($(".dialog .choice input").checked);
  $$(".dialog .choice input")[1].click();
  $(".dialog .primary").click();
};
await bring();
await until(() => segment() === "topic/search" && !$(".popup") && !$(".dialog"));
assert.deepEqual(plain(last("switch")), {
  ids: [0],
  to: { branch: "topic/search", create: false, base: null, stash: false },
});

// A slow switch shows where it goes at once, and nothing reads the repository until it is done.
let release;
hold = new Promise((done) => (release = done));
await until(() => !$('.branch-name[aria-busy="true"]'));
press("b", { metaKey: true });
await until(() => byText(".popup .option", "trunk"));
byText(".popup .option", "trunk").click();
await bring();
await until(() => segment() === "trunk" && !$(".popup"));
assert.match($(".branch-name").title, /Switching branch…/);
assert.ok($(".branch-name .spin"));
const statuses = count("status");
events[0].onmessage();
window.dispatchEvent(new window.Event("focus"));
await new Promise((done) => setTimeout(done, 50));
assert.equal(count("status"), statuses);
hold = null;
release();
await until(() => !$('.branch-name[aria-busy="true"]'));
assert.ok(count("status") > statuses);
assert.equal(segment(), "trunk");

// A menu that was open before shows its branches from the first moment, without asking Git again.
press("b", { metaKey: true });
await until(() => byText(".popup .option", "topic/search"));
await new Promise((done) => setTimeout(done, 50));
press("b", { metaKey: true });
await until(() => !$(".popup"));
const listed = count("branches");
press("b", { metaKey: true });
await until(() => $(".popup"));
assert.ok(byText(".popup .option", "topic/search"));
assert.equal(byText(".popup", "Loading branches"), undefined);
// Typing in a scrolled list goes back to the best match at its top.
$(".popup .options").scrollTop = 90;
type($(".popup .finder input"), "topic");
assert.equal($(".popup .options").scrollTop, 0);
await new Promise((done) => setTimeout(done, 50));
assert.equal(count("branches"), listed);
press("b", { metaKey: true });
await until(() => !$(".popup"));

// A change made outside of Merge Deck.
branches[0] = "external-change";
const reads = count("diff");
events[0].onmessage();
await until(() => segment() === "external-change" && count("diff") > reads);

// Reading a file again uses the cache until the repository changes.
$('.file[title="file-1"]').click();
await until(() => code().includes("file-1"));
const before = count("diff");
$('.file[title="file-0"]').click();
await until(() => code().includes("file-0"));
$('.file[title="file-1"]').click();
await until(() => code().includes("file-1"));
assert.equal(count("diff"), before);
events[0].onmessage();
await until(() => count("diff") > before);

// Hunks, lines and files.
const hunk = () => $(".hunk-stage");
const idle = () => !hunk()?.hasAttribute("aria-disabled");
await until(idle);
assert.ok($(".commit .primary").disabled);
assert.equal($('.file[title="file-1"] [role="img"][aria-label="Modified"]').textContent, "M", "A letter says what happened to a file");
// Everything is ticked from the start, and ticking whole files leaves the index alone.
assert.ok(check("file-1").checked);
assert.match($(".commit .primary").textContent, /Commit 1,000 files/);
$('[aria-label="Include all files"]').click();
await until(() => !check("file-1").checked && hunk()?.checked === false && idle());
hunk().click();
await until(() => check("file-1").checked && hunk()?.checked && idle());
assert.match($(".commit .primary").textContent, /Commit 1 file$/);
hunk().click();
await until(() => !check("file-1").checked && hunk()?.checked === false && idle());
assert.equal(count("stage") + count("stageAll") + count("stageLines"), 0);
$('[data-line="1"]').dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
assert.equal($$(".line.staged").length, 0);
window.document.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true }));
await until(() => check("file-1").indeterminate && idle());
assert.deepEqual(lines, [[1, 2]]);
await until(() => $$(".line.staged").length === 1);
check("file-1").click();
await until(() => check("file-1").checked && !check("file-1").indeterminate && idle());

// The context menu of a hidden commit warning, and the filter that causes it.
assert.equal($(".hidden-files"), null);
press("l", { metaKey: true });
await until(() => window.document.activeElement === $("[data-filter]"));
type($("[data-filter]"), "file-99");
await until(() => $$(".file").length === 11);
assert.match($(".hidden-files").textContent, /1 ticked file is hidden/);
type($(".commit input"), "Example");
type($(".commit textarea"), "Why it matters");
await until(() => !$(".commit .primary").disabled);
$(".commit .primary").click();
await until(() => /cannot see/.test($('[role="dialog"]')?.textContent));
byText('[role="dialog"] button', "Cancel").click();
await until(() => !$('[role="dialog"]'));
assert.equal(count("commit"), 0);
$('[aria-label="Clear search"]').click();
await until(() => check("file-1") && !$("[data-filter]").value);
assert.equal($(".hidden-files"), null);
assert.match($(".commit .primary").textContent, /Commit 1 file$/);

// A failing hook keeps the draft and offers a way around.
hook = true;
$(".commit .primary").click();
await until(() => /lint failed/.test($('.commit [role="alert"]')?.textContent));
assert.equal($(".commit input").value, "Example");
await until(() => !byText(".commit button", "Commit without hooks").disabled);
byText(".commit button", "Commit without hooks").click();
await until(() => count("commit") === 2 && $(".commit input").value === "" && check("file-1").checked);
assert.ok(!check("file-2").checked, "What was left out of a commit stays out");

// Several files at once.
$('.file[title="file-2"]').click();
await until(() => $('.file.on[title="file-2"]'));
$('.file[title="file-4"]').dispatchEvent(new window.MouseEvent("click", { bubbles: true, shiftKey: true }));
await until(() => $$(".file.on").length === 3);
$('.file[title="file-3"]').dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
await until(() => byText('[role="menuitem"]', "Discard changes to 3 files"));
press("Escape", {}, $('[role="menu"]'));
await until(() => !$('[role="menu"]'));

// History is only read once it is opened, and in pages.
assert.equal(count("history"), 0);
$$(".tabs button")[1].click();
await until(() => code().includes("committed"));
assert.match($(".files-name").textContent, /^z/);
assert.match($(".about").textContent, /The reason.*Sam/);
// Headings say which commits wait for a push, and when the others were made.
assert.deepEqual($$(".day").map((day) => day.textContent), ["Not pushed", "November 2023"]);
assert.match($(".day + .entry").textContent, /Commit 0/);
assert.equal($$(".unpushed").length, 0);
assert.equal($(".entry .chip").textContent, "v1");
assert.ok($$(".entry").length < 60);
assert.equal(count("history"), 1);
// Authors show their initials until their picture is there, and keep them if GitHub does not know them.
const [known, unknown] = $$(".entry .person");
assert.match(known.querySelector("img").src, /email=Sam%40example\.invalid&s=64$/);
assert.equal(known.textContent, "S");
known.querySelector("img").dispatchEvent(new window.Event("load"));
await until(() => known.textContent === "" && !known.querySelector("img").hidden);
Object.defineProperty(unknown.querySelector("img"), "naturalWidth", { value: 420 });
unknown.querySelector("img").dispatchEvent(new window.Event("load"));
await until(() => unknown.textContent === "S" && !unknown.querySelector("img"));
scroll($('[aria-label="Commits"]'), 90 * 46);
await until(() => $$(".entry").some((e) => e.textContent.includes("Commit 101")));
assert.deepEqual([last("history").skip, count("history")], [100, 2]);
scroll($('[aria-label="Commits"]'), 0);
await until(() => byText(".entry", "Commit 3"));
// Several commits read as one change.
byText(".entry", "Commit 1").click();
await until(() => byText(".entry.on", "Commit 1"));
byText(".entry", "Commit 3").dispatchEvent(new window.MouseEvent("click", { bubbles: true, shiftKey: true }));
await until(() => count("details") && last("details").from === hashOf(3) && last("details").to === hashOf(1));
$$(".tabs button")[0].click();

// Pushing happens on request, and a failure is shown with Git's own words.
assert.equal(count("sync"), 0);
ahead = 2;
events[0].onmessage();
await until(() => $(".sync b").textContent === "Push 2");
assert.match($(".sync button").title, /2 commits to push to origin/);
refuse = "rejected by remote";
$(".sync button").click();
await until(() => $('.notice[role="alert"]')?.textContent.includes("One: rejected by remote"));
refuse = null;
await until(() => $(".sync b").textContent === "Push 2");
$(".sync button").click();
await until(() => $(".sync b").textContent === "Fetch");
assert.equal(last("sync").action, "push");
await until(() => !$(".notice"));

// Settings are saved by Rust and change the diff at once.
press("s", { metaKey: true, altKey: true });
await until(() => $(".code.split .half"));
assert.equal(settings.split, true);
press("s", { metaKey: true, altKey: true });
await until(() => $(".code") && !$(".code.split"));

// The settings dialog opens from the project menu. Everything applies at once and is saved.
$(".project").click();
await until(() => $(".popup .option"));
type($(".popup input"), "settings");
await until(() => byText(".popup .options .option", "Settings…"));
press("Enter", {}, $(".popup input"));
await until(() => $(".prefs"));
$('[data-tab="diffs"]').click();
await until(() => $("#setting-signs"));
$('label[for="setting-signs"]').click();
await until(() => !$(".pane .code.signs") && settings.signs === false);
// Only installed fonts are offered, and a chosen one that is missing stays in the list.
const offers = async (...fonts) => {
  $("#setting-codeFont").click();
  await until(() => $$(".picker[data-open] .option").map((row) => row.textContent).join() === fonts.join());
};
const chooseFont = async (font) => {
  byText(".picker[data-open] .option", font).click();
  await until(() => !$(".picker[data-open]") && $("#setting-codeFont").textContent === font);
};
const withFonts = async (...installed) => {
  Object.defineProperty(window.HTMLSpanElement.prototype, "offsetWidth", {
    configurable: true,
    get() {
      return installed.some((font) => this.style.fontFamily.includes(font)) ? 2 : 1;
    },
  });
  $('[data-tab="tools"]').click();
  await until(() => !$("#setting-codeFont"));
  $('[data-tab="diffs"]').click();
  await until(() => $("#setting-codeFont"));
};
const codeFont = () => window.document.documentElement.style.getPropertyValue("--code-font");
await withFonts("Menlo", "Fira Code");
const standard = $("#setting-codeFont").textContent;
assert.match(standard, /^Standard/);
await offers(standard, "Menlo", "Fira Code");
await chooseFont("Fira Code");
assert.equal(settings.codeFont, "Fira Code");
assert.equal(codeFont(), '"Fira Code"');
await withFonts("Menlo");
await offers(standard, "Fira Code", "Menlo");
await chooseFont(standard);
assert.equal(settings.codeFont, "");
assert.equal(codeFont(), "");
delete window.HTMLSpanElement.prototype.offsetWidth;
$('[data-tab="tools"]').click();
await until(() => /Automatic \(Zed\)/.test($("#setting-editor")?.textContent));
const pick = async (text) => {
  $("#setting-editor").click();
  await until(() => byText(".picker[data-open] .option", text));
  press("Escape", {}, byText(".picker[data-open] .option", text));
  await until(() => !$(".picker[data-open]"));
  assert.ok($(".prefs"), "Escape only closes the list");
  $("#setting-editor").click();
  await until(() => byText(".picker[data-open] .option", text));
  byText(".picker[data-open] .option", text).click();
  await until(() => !$(".picker[data-open]"));
};
$("#setting-editor-label").click();
assert.equal($("#setting-editor").getAttribute("aria-expanded"), "false", "Only the box opens the list, not its name");
await pick("Another app");
await until(() => $("#setting-editor-command"));
for (const [command, name] of [
  ["/usr/local/bin/subl --add %", "subl"],
  ['"/Applications/My Editor.app" %', "My Editor"],
  ["Visual Studio Code", "Visual Studio Code"],
]) {
  type($("#setting-editor-command"), command);
  await until(() => menuText("editor") === "Open in " + name);
}
await pick("Automatic");
await until(() => menuText("editor") === "Open in Zed");
$('[data-tab="commits"]').click();
await until(() => $("#setting-email"));
type($("#setting-email"), "b@example.invalid");
await until(() => $("#setting-email").value === "b@example.invalid");
// Closing any way saves the identity, too.
press("Escape", {}, $("#setting-email"));
await until(() => !$(".prefs"));
assert.equal(last("saveIdentity").identity.email, "b@example.invalid");
press(",", { metaKey: true });
await until(() => $(".prefs"));
// What cannot be saved is said once, and the next try closes without it.
$('[data-tab="commits"]').click();
await until(() => $("#setting-email"));
type($("#setting-email"), "");
await until(() => $("#setting-email").value === "");
$('[aria-label="Close settings"]').click();
await until(() => /Git refused the email/.test($('.prefs [role="alert"]')?.textContent));
$('[aria-label="Close settings"]').click();
await until(() => !$(".prefs"));
press(",", { metaKey: true });
await until(() => $(".prefs"));
// The search finds every setting, opens its page and marks it.
let finding = $('[aria-label="Search settings"]');
for (const name of $$("[data-tab]").map((el) => el.textContent)) {
  type(finding, name);
  const hits = () => [...(byText(".hit-page", name)?.parentElement.querySelectorAll(".hit") ?? [])];
  await until(() => hits().length);
  for (let i = 0; i < hits().length; i++) {
    hits()[i].click();
    await until(() => hits()[i].hasAttribute("aria-current") && $(".prefs-main h2").textContent === name);
    const marked = $$(".prefs .target");
    assert.equal(marked.length, 1, hits()[i].textContent);
    assert.ok(marked[0].textContent.includes(hits()[i].firstChild.textContent), hits()[i].textContent);
  }
}
// The palette lists the settings behind the actions, and opens them the same way.
press("Escape", {}, finding);
await until(() => finding.value === "");
press("Escape", {}, finding);
await until(() => !$(".prefs"));
const palette = async (text, expected) => {
  press("k", { metaKey: true });
  await until(() => $(".palette input"));
  type($(".palette input"), text);
  await until(() => $(".palette .option b")?.textContent === expected);
};
await palette("delete branch", "Delete Branch");
assert.equal(menuText("deleteBranch"), "Delete…", "The menu bar keeps its short name");
type($(".palette input"), "");
await until(() => $$(".palette .option").length > 20);
assert.deepEqual($$(".palette .option").filter((row) => !row.querySelector(".row-icon > *")).map((row) => row.textContent), [], "Every row has an icon");
type($(".palette input"), "editor");
await until(() => $(".palette .option b").textContent === "Open in Zed");
assert.ok(byText(".palette .option", "Apps and folders"));
press("Escape", {}, $(".palette input"));
await until(() => !$(".palette"));
for (const [text, name, id] of [["tab size", "Tab size", "setting-tabSize"], ["email", "Email", "setting-email"]]) {
  await palette(text, name);
  press("Enter", {}, $(".palette input"));
  await until(() => $(".lit .target #" + id) && window.document.activeElement.id === id);
  $('[data-tab="branches"]').click();
  await until(() => $(".prefs-main h2").textContent === "Branches");
  $('[aria-label="Close settings"]').click();
  await until(() => !$(".prefs"));
}
press(",", { metaKey: true });
await until(() => $(".prefs"));
type($('[aria-label="Search settings"]'), "commit");
await until(() => $(".hit-page").textContent === "Commits");
finding = $('[aria-label="Search settings"]');
type(finding, "bring local");
await until(() => $$(".hit").length === 1);
press("Enter", {}, finding);
await until(() => $(".target #setting-switching") && window.document.activeElement.id === "setting-switching");
type(finding, "One");
await until(() => byText(".hit", "One"));
byText(".hit", "One").click();
await until(() => $(".lit #repo-0.target"));
// It only lights up for a moment.
await until(() => $(".prefs-page:not(.lit) #repo-0.target"));
type(finding, "nothing like this");
await until(() => $(".prefs .no-match") && !$(".target"));
// The first Escape only empties the search.
press("Escape", {}, finding);
await until(() => finding.value === "" && $("[data-tab]"));
assert.ok($(".prefs"));
byText(".prefs button", "Restore defaults").click();
await until(() => $(".restore .plain"));
$(".restore .plain").click();
await until(() => settings.signs);
$('[aria-label="Close settings"]').click();
await until(() => !$(".prefs"));

// Menus only change entry by entry. Another structure would rebuild the menu bar, and that flashes.
byText(".tabs button", "History").click();
await until(() => $(".tabs [aria-selected=true]").textContent === "History");
byText(".tabs button", "Changes").click();
const shape = ({ menus }) => JSON.stringify(menus.map((m) => [m.text, m.items.map((i) => [i.id, i.role, i.key, i.checked === undefined])]));
assert.ok(count("set_menu") > 1);
assert.equal(new Set(calls.filter(([cmd]) => cmd === "set_menu").map(([, args]) => shape(args))).size, 1);

// A project shows its repositories and their branches together.
press("o", { metaKey: true });
await until(() => $(".adding input")?.value === "/src/" && folders().length === 4);
assert.match($(".adding .option").textContent, /OneAdded/);
await find("/src/two", "Two");
await until(() => $(".project b").textContent === "Two" && !$(".dialog"));
await until(() => count("unwatch") === 1);
press("t", { metaKey: true });
await until(() => $(".popup .option"));
byText(".menu-foot button", "Add").click();
await until(() => byText('[role="menuitem"]', "New project"));
byText('[role="menuitem"]', "New project").click();
await until(() => $(".dialog .pick"));
assert.ok($(".dialog .primary").disabled);
type($(".dialog input"), "Pair");
for (const box of $$(".pick input")) box.click();
await until(() => !$(".dialog .primary").disabled);
$(".dialog .primary").click();
await until(() => branch(1) === "trunk" && branch(0) === "external-change");
assert.deepEqual(projects, [{ id: 0, name: "Pair", repos: [0, 1] }]);

// Both repositories stay live, also the one that is not selected.
branches[1] = "side";
events[1].onmessage();
await until(() => branch(1) === "side");

// Fetching reaches every repository of the project.
const synced = count("sync");
$(".every button").click();
await until(() => $(".every.on") && $(".sync b").textContent === "Fetch");
$(".sync button").click();
await until(() => count("sync") === synced + 2);
// The project remembers how it was looked at.
await until(() => window.localStorage.getItem("relay.session.v2")?.includes('"together":{"p0":true}'));
$("[data-repo] button").click();
await until(() => !$(".every.on"));

// A switch that one repository cannot do names it and changes nothing.
refuse = [{ id: 1, reason: "Uncommitted changes would be overwritten." }];
press("b", { metaKey: true });
// The menu starts with the repository on screen, and says what a switch of all of them moves.
await until(() => byText(".scope [aria-selected='true']", "One"));
byText(".scope button", "All repositories").click();
await until(() => byText(".popup .option", "topic/search")?.querySelectorAll(".which .avatar").length === 2);
byText(".popup .option", "topic/search").click();
await bring();
await until(() => $('.dialog [role="alert"]'));
assert.match($('.dialog [role="alert"]').textContent, /No branches were switched.\s*Two: Uncommitted/);
assert.deepEqual([branch(0), branch(1)], ["external-change", "side"]);
// The question is still open, so the changes can stay behind instead.
refuse = null;
$(".dialog .choice input").click();
await until(() => $(".dialog .choice input").checked && $(".dialog .primary:enabled"));
$(".dialog .primary").click();
await until(() => last("switch").to.stash);
await until(() => branch(0) === "topic/search" && branch(1) === "topic/search");
await until(() => !$(".popup") && !$(".dialog"));

// The session is remembered.
await until(() => window.localStorage.getItem("relay.session.v2")?.includes('"project":0'));
const session = window.localStorage.getItem("relay.session.v2");
const savedProjects = plain(projects);

// The settings manage every project and repository, and none of it changes what is open.
press("t", { metaKey: true });
await until(() => $(".popup .option"));
byText(".menu-foot button", "Manage").click();
await until(() => $$(".manage-row").length === 3);
const over = ".dialog:not(.prefs)";
const rows = () => $$(".manage-row b").map((name) => name.textContent);
const more = async (name, item) => {
  $(`[aria-label="More for ${name}"]`).click();
  await until(() => byText('[role="menuitem"]', item));
  byText('[role="menuitem"]', item).click();
  await until(() => $(over));
};
// On macOS a clicked button leaves the focus to the dialog. Closing the menu must not move it into the search.
$(".prefs").focus();
$('[aria-label="More for Pair"]').click();
await until(() => $('[role="menu"]')?.contains(window.document.activeElement));
press("Escape", {}, window.document.activeElement);
await until(() => !$('[role="menu"]') && window.document.activeElement !== window.document.body);
assert.ok(window.document.activeElement === $(".prefs"), "The focus goes back to where it was");
assert.deepEqual(rows(), ["Pair", "One", "Two"]);
assert.equal($(".manage-row .pile").children.length, 2);
const homes = () => $$(".manage-row .home").map((home) => home.textContent);
assert.deepEqual(homes(), [], "With everything in one project, its name is not repeated");
byText(".prefs button", "Add repository").click();
await until(() => byText('[role="menuitem"]', "Add from this computer"));
byText('[role="menuitem"]', "Add from this computer").click();
await until(() => $(".adding"));
await find("/src/three", "Three");
await until(() => rows().includes("Three") && !$(over));
assert.deepEqual(homes(), ["Pair", "Pair"]);
assert.deepEqual(projects, savedProjects, "A new repository joins no project by itself");
assert.equal($$("[data-repo]").length, 2);

byText(".prefs button", "New project").click();
await until(() => $(".picks"));
assert.ok($(over + " .primary").disabled);
type($(over + " input"), "Solo");
$$(".picks input")[2].click();
await until(() => !$(over + " .primary").disabled);
$(over + " .primary").click();
await until(() => rows().includes("Solo") && !$(over));
assert.deepEqual(projects[1], { id: 1, name: "Solo", repos: [2] });
assert.equal($(".project b").textContent, "Pair");
assert.ok($(".prefs"), "The settings stay open behind their dialogs");

await more("Three", "Rename");
type($(over + " input"), "Third");
$(over + " .primary").click();
await until(() => rows().includes("Third") && !$(over));
assert.equal(settings.names[2], "Third");

// A project can take repositories that Merge Deck does not know yet. What fails is named.
const picks = () => $$(".pick").map((row) => row.querySelector("b").textContent + (row.querySelector("input").checked ? "+" : ""));
await more("Solo", "Edit");
assert.deepEqual(picks(), ["Third+", "One", "Two"]);
// The dialog of the system can pick several at once.
chosen = ["/src/Four", "/src/plain", "/src/Two"];
const choose = async () => {
  byText(".dialog button", "Add from this computer").click();
  await until(() => byText(".adding footer button", "Finder") ?? byText(".adding footer button", "Browse"));
  $(".adding footer button").click();
  await until(() => !$(".adding"));
};
await choose();
await until(() => $(over + ' [role="alert"]'));
assert.equal($(over + ' [role="alert"]').textContent, "plain: This folder is not a Git repository.");
assert.deepEqual(picks(), ["Four+", "Two+", "Third+", "One"]);
// A single folder without Git can become a repository.
chosen = ["/src/plain"];
await choose();
await until(() => byText(".dialog-title", "Create a repository"));
press("Escape", {}, byText(".dialog-title", "Create a repository").closest(".dialog").querySelector("input"));
await until(() => !byText(".dialog-title", "Create a repository"));
byText(over + " button", "Clone").click();
await until(() => byText(".dialog-title", "Clone a repository"));
const cloneForm = byText(".dialog-title", "Clone a repository").closest(".dialog");
type(cloneForm.querySelectorAll("input")[0], "owner/five");
type(cloneForm.querySelectorAll("input")[1], "/src/Five");
await until(() => !cloneForm.querySelector(".primary").disabled);
let finish;
cloning = new Promise((resolve) => (finish = resolve));
cloneForm.querySelector(".primary").click();
await until(() => says && cloneForm.textContent.includes("Connecting to github.com"));
assert.deepEqual(plain(last("clone")), { url: "https://github.com/owner/five.git", path: "/src/Five" });
says("remote: Counting objects:  20% (4/20)");
await until(() => cloneForm.textContent.includes("Waiting for the server to prepare the files20%"));
says("Receiving objects:  45% (898/1995), 4.16 MiB | 8.22 MiB/s");
await until(() => cloneForm.textContent.includes("Downloading4.16 MiB at 8.22 MiB/s45%"));
assert.equal(cloneForm.querySelector('[role="progressbar"]').getAttribute("aria-valuenow"), "45");
says("Updating files:  50% (1000/2000)");
await until(() => cloneForm.textContent.includes("Writing files1,000 of 2,00050%"));
finish();
cloning = null;
await until(() => picks()[0] === "Five+" && !byText(".dialog-title", "Clone a repository"));
assert.deepEqual(projects[1].repos, [2], "Nothing is saved before the button is pressed");
$(over + " .primary").click();
await until(() => !$(over));
assert.deepEqual(projects[1], { id: 1, name: "Solo", repos: [2, 3, 1, 4] });
assert.equal($(".project b").textContent, "Pair");
for (const name of ["Four", "Five"]) {
  await more(name, "Remove repository");
  $(over + " .primary").click();
  await until(() => !rows().includes(name) && !$(over));
}
await more("Solo", "Edit");
$$(".pick input")[1].click();
await until(() => picks()[1] === "Two");
$(over + " .primary").click();
await until(() => !$(over));
assert.deepEqual(projects[1].repos, [2]);

// Escape only closes the upper dialog.
await more("Solo", "Remove project");
press("Escape", {}, $(over + " .primary"));
await until(() => !$(over));
assert.ok($(".prefs") && rows().includes("Solo"));

// A project goes with its last repository.
await more("Third", "Remove repository");
$(over + " .primary").click();
await until(() => String(rows()) === "Pair,One,Two" && !$(over));
assert.deepEqual(plain(last("removeRepository")), { id: 2, trash: false });
assert.deepEqual(projects, savedProjects);
assert.equal($(".project b").textContent, "Pair");
window.close();

async function reopen(saved, repos, list, { broken = {}, status = {}, settings = null, answers = {}, native = {}, drafts, listeners = {}, platform, system = [] } = {}) {
  const heard = [];
  const w = boot({ "relay.session.v2": saved, "mergedeck.drafts": drafts }, async (command, params) => {
    if (command === "plugin:event|listen") listeners[params.event] = params.handler;
    if (command in native) return native[command]();
    if (command !== "call") return system.push(command);
    const { cmd, args } = params.call;
    heard.push([cmd, args]);
    if (answers[cmd]) return plain((await answers[cmd](args)) ?? null);
    if (cmd === "load") {
      if (list instanceof Error) throw list;
      return { repos: repos.map((path) => path && { path, missing: false }), projects: list, settings };
    }
    if (cmd === "folders") return { path: "/src", parent: "/", repo: false, folders: [] };
    if (cmd === "addRepository") throw "[plain] Choose a folder inside an existing Git repository.";
    if (cmd === "tools") return { editors: [], terminals: [] };
    if (cmd === "history") return { commits: [], local: [], more: false };
    if (cmd === "identity") return { name: "", email: "", defaultBranch: "" };
    if (cmd === "diff") return { raw: args.file.name.endsWith(".bin") ? "" : "@@ -1 +1,2 @@\n a\n+b\n", tag: "t", staged: [] };
    if (cmd === "conflict") {
      if (args.file.endsWith(".bin")) throw "This is not a text file.";
      const clash = (n) => ({ ours: `our ${n}\n`, theirs: `their ${n}\n` });
      return { tag: "c1", pieces: [clash(1), { text: "same\n".repeat(50) }, clash(2)] };
    }
    if (cmd === "status") {
      if (broken[args.id]) throw broken[args.id];
      return statusOf("trunk", [], { upstream: null, remotes: [], ...status });
    }
    return null;
  }, platform).window;
  return { w, heard, ...driver(w) };
}
const conflicts = {
  files: [{ name: "a.txt", code: "Conflict", staged: false, unstaged: true, conflict: "UU" }],
  operation: { kind: "rebase", name: "main", branch: "topic", step: 2, total: 3 },
};
const [back, gaps, damaged, stuck] = await Promise.all([
  reopen(session, ["/src/One", "/src/Two"], projects, {
    broken: { 0: "Folder is gone" },
    settings: { names: { 1: "Second" }, theme: "dark" },
  }),
  // Removed repositories leave empty slots. The others keep their IDs.
  reopen("not json", [null, "/src/One"], []),
  reopen(null, ["/src/One"], Error("Cannot read projects")),
  reopen(null, ["/src/One"], [], { status: conflicts }),
]);
await back.until(() => back.$$("[data-repo]").length === 2);
assert.equal(back.$(".project b").textContent, "Pair");
assert.equal(back.w.document.documentElement.dataset.theme, "dark");
await back.until(() => /Can't read repository/.test(back.$("[data-repo]").textContent));
assert.match(back.$(".pane").textContent, /Can’t read.*Folder is gone/);
assert.ok(back.byText(".pane .empty button", "Locate the folder…"));
back.press("2", { metaKey: true, altKey: true, code: "Digit2" });
await back.until(() => back.$(".pane").getAttribute("aria-label") === "Second" && /Nothing to commit/.test(back.$(".pane").textContent));
await gaps.until(() => gaps.$(".pane")?.textContent.includes("Nothing to commit"));
assert.equal(gaps.$(".sync b").textContent, "No remote");
// With nothing to commit there is still somewhere to go, but nothing that needs a remote.
assert.deepEqual(gaps.$$(".tiles button").map((button) => button.ariaLabel).slice(2), ["Open in Terminal"]);
assert.equal(gaps.$(".now button:enabled"), null);
gaps.$$(".tiles button")[1].click();
await gaps.until(() => gaps.heard.some(([cmd]) => cmd === "reveal"));
// The most useful step comes first: replace, combine, pull, push or publish.
const github = { remotes: [{ name: "origin", url: "https://github.com/a/b.git" }], upstream: "origin/trunk" };
for (const [status, count, text, asks] of [
  [{ ahead: 2, behind: 3, rewritten: true }, "2 commits", "Force push…"],
  [{ ahead: 2, behind: 3 }, "32", "Pull", "pull"],
  [{ behind: 3 }, "3 commits", "Pull", "pull"],
  [{ ahead: 1 }, "1 commit", "Push", "push"],
  [{ upstream: null }, "", "Publish branch", "publish"],
  [{ stashes: 2 }, "", "Up to date"],
]) {
  const calm = await reopen(null, ["/src/One"], [], { status: { ...github, ...status } });
  await calm.until(() => calm.$(".now b")?.textContent === text);
  assert.equal(calm.$(".now small").textContent, count);
  assert.equal(calm.$(".now h2"), null, "The key says it all");
  assert.equal(!calm.$(".now button").disabled, text !== "Up to date");
  assert.ok(calm.$('.tiles [aria-label="View on GitHub"]'));
  const before = calm.heard.length;
  calm.$(".now button:enabled")?.click();
  if (asks) await calm.until(() => calm.heard.slice(before).some((call) => JSON.stringify(call).includes(asks)));
  else if (!status.stashes) await calm.until(() => /Force push to origin.trunk/.test(calm.$('[role="dialog"]')?.textContent));
  if (status.stashes) {
    assert.equal(calm.$(".stash-row").textContent, "2 stashes");
    calm.$(".stash-row").click();
    await calm.until(() => calm.heard.some(([cmd]) => cmd === "stashes"));
  }
  calm.w.close();
}
// A pull that local changes stop puts them aside first, once somebody agrees.
{
  const files = [{ name: "a.txt", code: "M", staged: false, unstaged: true }];
  const done = [];
  const answers = {
    sync({ action }) {
      if (action !== "pull") return;
      done.push("pull");
      if (!done.includes("stash")) throw "[dirty] Your local changes to a.txt would be overwritten by merge.";
    },
    stash: () => void done.push("stash"),
  };
  const held = await reopen(null, ["/src/One"], [], { answers, status: { ...github, behind: 1, files } });
  await held.until(() => held.byText(".sync button:enabled", "Pull"));
  held.byText(".sync button", "Pull").click();
  await held.until(() => /Stash your changes first/.test(held.$('[role="dialog"]')?.textContent));
  assert.deepEqual(done, ["pull"]);
  held.$('[role="dialog"] .primary').click();
  await held.until(() => done.length === 3);
  assert.deepEqual(done, ["pull", "stash", "pull"]);
  held.w.close();
}
// Without the question, local changes that are in the way can be put aside from the message.
{
  const files = [{ name: "a.txt", code: "M", staged: false, unstaged: true }];
  const answers = {
    branches: () => ({ main: "trunk", list: [{ name: "trunk", time: 2 }, { name: "topic", time: 1 }] }),
    switch: ({ to }) => (to.stash ? [] : [{ id: 0, reason: "Uncommitted changes would be overwritten.", dirty: true }]),
  };
  const mover = await reopen(null, ["/src/One"], [], { answers, settings: { switching: "bring" }, status: { files } });
  await mover.until(() => mover.$(".segment.branch-name"));
  mover.$(".segment.branch-name").click();
  await mover.until(() => mover.byText(".popup .option", "topic"));
  mover.byText(".popup .option", "topic").click();
  await mover.until(() => mover.byText(".notice button", "Stash changes and switch"));
  assert.match(mover.$(".notice").textContent, /Could not switch to topic/);
  mover.byText(".notice button", "Stash changes and switch").click();
  await mover.until(() => mover.heard.some(([cmd, args]) => cmd === "switch" && args.to.stash));
  mover.w.close();
}
// A look at the remote that failed must not pass for good news.
{
  let down = true;
  const sync = () => {
    if (down) throw "[auth] Authentication failed";
  };
  const blind = await reopen(null, ["/src/One"], [], { status: github, answers: { sync } });
  await blind.until(() => blind.$(".now b")?.textContent === "Up to date");
  blind.press("t", { metaKey: true, shiftKey: true });
  await blind.until(() => blind.$(".now h2")?.textContent === "Could not look for new commits");
  assert.match(blind.$(".now").textContent, /origin did not accept your sign-in/);
  assert.equal(blind.$(".sync b").textContent, "Fetch failed");
  down = false;
  await blind.until(() => blind.$(".now button:enabled b")?.textContent === "Try again");
  blind.$(".now button").click();
  await blind.until(() => blind.$(".now b").textContent === "Up to date");
  blind.w.close();
}
// The list names the branch of every repository, what there is to pull, and where nobody could look.
{
  const status = ({ id }) =>
    id === 1 ? statusOf("trunk", [], { behind: 3 }) : statusOf("", [], { branch: null, detached: true, operation: conflicts.operation });
  const sync = ({ id }) => {
    if (id === 1) throw "[auth] Authentication failed";
  };
  const list = await reopen(null, ["/src/One", "/src/Two"], [{ id: 0, name: "Pair", repos: [0, 1] }], { answers: { status, sync } });
  const texts = (selector) => list.$$(selector).map((el) => el.textContent);
  await list.until(() => texts(".repo .branch").join() === "2 branches,topic,trunk");
  assert.deepEqual(texts(".repo .to-pull"), ["3", "3"], "The project and the repository both say it");
  assert.equal(list.$(".repo .missed"), null);
  list.press("t", { metaKey: true, shiftKey: true });
  await list.until(() => list.$('[data-repo="1"] .missed'));
  assert.match(list.$(".repo .missed").title, /origin did not accept your sign-in/);
  assert.equal(list.$('[data-repo="0"] .missed'), null);
  list.w.close();
}
// Git asks for a name and a password in one dialog, and says when the server refused them.
{
  const listeners = {};
  const server = await reopen(null, ["/src/One"], [], { listeners });
  await server.until(() => listeners.question !== undefined);
  const ask = (key, signIn, text = "") => server.w.callbacks[listeners.question]({ event: "question", id: 1, payload: { key, text, signIn } });
  const send = () => server.$(".dialog .primary").click();
  const field = (type) => server.$(`.dialog input[type="${type}"]`);
  const place = "https://git.corp:8443";
  const heard = () => plain(server.heard.findLast(([cmd]) => cmd === "answer")?.[1] ?? null);
  ask(1, { place, user: null, fixed: false, refused: false });
  await server.until(() => server.byText(".dialog-title", "Sign in to git.corp:8443"));
  assert.ok(server.$(".dialog .primary").disabled);
  server.type(field("text"), "sam");
  server.type(field("password"), "bad");
  await server.until(() => !server.$(".dialog .primary").disabled);
  send();
  await server.until(() => heard()?.key === 1 && !server.$(".dialog"));
  assert.deepEqual(heard(), { key: 1, user: "sam", value: "bad" });
  // The name stays, so only the password has to be typed again.
  ask(2, { place, user: "sam", fixed: false, refused: true });
  await server.until(() => /did not accept your sign-in/.test(server.$(".dialog-text")?.textContent));
  assert.equal(field("text").value, "sam");
  server.press("Escape", {}, field("password"));
  await server.until(() => heard().key === 2 && !server.$(".dialog"));
  assert.deepEqual(heard(), { key: 2, user: null, value: null });
  // A name that is already decided cannot be changed.
  ask(3, { place, user: "sam", fixed: true, refused: false });
  await server.until(() => field("password"));
  assert.equal(field("text"), null);
  assert.match(server.$(".dialog-text").textContent, /User name: sam/);
  server.type(field("password"), "good");
  await server.until(() => !server.$(".dialog .primary").disabled);
  send();
  await server.until(() => heard().key === 3 && !server.$(".dialog"));
  // Everything else is still a question in the words of SSH.
  ask(4, null, "Enter passphrase for key '/a': ");
  await server.until(() => /Enter passphrase/.test(server.$(".dialog-text")?.textContent));
  server.type(field("password"), "key");
  send();
  await server.until(() => heard().key === 4);
  assert.deepEqual(heard(), { key: 4, user: null, value: "key" });
  server.w.close();
}
// On Windows the app draws the title bar, with the same menus in it.
{
  const system = [];
  const win = await reopen(null, ["/src/One"], [], {
    platform: "Win32",
    system,
    status: { files: [{ name: "a.txt", code: "M", staged: false, unstaged: true }] },
  });
  await win.until(() => win.$$(".menubar button").length === 7);
  assert.deepEqual(win.$$(".menubar button").map((b) => b.textContent), ["File", "Edit", "View", "Repository", "Branch", "Commit", "Help"]);
  const mouse = (type, el) => el.dispatchEvent(new win.w.MouseEvent(type, { bubbles: true, cancelable: true }));
  const choose = async (menu, item) => {
    mouse("mousedown", win.byText(".menubar button", menu));
    await win.until(() => win.byText(".menubar-menu .option", item));
    win.byText(".menubar-menu .option", item).click();
  };
  // Edit acts on the field that had the focus.
  await win.until(() => win.$(".summary input"));
  const edits = [];
  win.w.document.execCommand = (name) => edits.push([name, win.w.document.activeElement === win.$(".summary input")]);
  win.$(".summary input").focus();
  win.press("Alt");
  win.w.document.dispatchEvent(new win.w.KeyboardEvent("keyup", { key: "Alt", bubbles: true }));
  assert.equal(win.w.document.activeElement.textContent, "File", "Alt goes to the menus");
  await choose("Edit", "Undo");
  assert.deepEqual(edits, [["undo", true]]);
  await win.until(() => !win.$(".menubar-menu"));
  // The window can be moved and closed while a dialog is open, and the dialog stays.
  await choose("Help", "Keyboard Shortcuts");
  await win.until(() => win.$(".dialog"));
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) mouse(type, win.$(".window-button.close"));
  await win.until(() => system.includes("plugin:window|close"));
  assert.ok(win.$(".dialog:not([data-closed])"));
  assert.ok(!system.includes("set_menu"), "There is no second menu bar");
  win.w.close();
}
// Pull requests of all repositories in one place, and new ones for all of them at once.
{
  const pull = (number, more) => ({
    number, title: "Pull " + number, body: "", url: "https://github.com/a/b/pull/" + number, author: "Sara", mine: false, approved: false,
    source: "topic", target: "main", head: "c".repeat(40), draft: false, fork: false, review: "none", checks: [], conflicts: false, auto: false, ...more,
  });
  const lint = (state, optional = false) => ({ name: "lint", state, optional });
  const lists = {
    0: [pull(1, { source: "other", checks: [lint("failed")] }), pull(2, { review: "approved", checks: [lint("ok"), lint("failed", true)] })],
    1: [],
  };
  let signed = false;
  let refuseFirst = true;
  let arrive;
  const late = new Promise((resolve) => (arrive = resolve));
  const team = await reopen(null, ["/src/One", "/src/Two", "/src/Three"], [{ id: 1, name: "Team", repos: [0, 1, 2] }], {
    answers: {
      async status({ id }) {
        if (id === 2) await late;
        return statusOf("topic", [], { ...github, upstream: "origin/topic", ahead: 1 });
      },
      pulls: ({ id }) => {
        if (id === 2) throw "Azure is down";
        if (id === 1 && !signed) throw "[signin] GitHub needs a sign-in that can see b.";
        return { site: "GitHub", from: "cli", list: lists[id], ways: ["squash", "merge"], canWait: true, more: false };
      },
      saveToken: ({ token }) => (signed = token === "secret"),
      actOnPull: () => true,
      branches: ({ id }) => ({ main: id === 2 ? "topic" : "main", list: [] }),
      compare: () => ({ hash: "", ahead: 1, behind: 0, conflicts: [] }),
      details: () => ({ message: "Add search\n\nPeople asked for it", committer: "", email: "", time: 0, files: [] }),
      createPull: ({ id }) => {
        if (id === 1 && refuseFirst) throw "Try later";
        return { number: 10 + id, url: "https://github.com/a/b/pull/1" + id };
      },
    },
  });
  const sent = (cmd) => plain(team.heard.filter(([name]) => name === cmd).map(([, args]) => args));
  await team.until(() => team.$$("[data-repo]").length === 3 && team.$(".sync b")?.textContent === "Push 1");
  const open = () => team.press("r", { metaKey: true, altKey: true, code: "KeyR" });
  open();
  await team.until(() => team.$$(".pulls .option").length === 2 && team.byText(".pulls p", "needs a sign-in"));
  // One that Git is still reading joins later.
  assert.equal(team.$('.pulls [role="alert"]'), null);
  arrive();
  await team.until(() => team.$('.pulls [role="alert"]'));
  const rows = () => team.$$(".pulls .option").map((o) => [o.querySelector("b").textContent, o.querySelector(".state").textContent]);
  assert.deepEqual(rows(), [["Pull 2", "Approved"], ["Pull 1", "1 check failed"]], "The current branch comes first, optional checks do not count");
  assert.match(team.$('.pulls [role="alert"]').textContent, /Azure is down/);
  // Signing in leads back to the list.
  team.byText(".pulls button", "Sign in…").click();
  await team.until(() => team.$('.dialog input[type="password"]'));
  team.type(team.$('.dialog input[type="password"]'), "secret");
  await team.until(() => !team.$(".dialog .primary").disabled);
  team.$(".dialog .primary").click();
  await team.until(() => team.$(".pulls") && !team.byText(".pulls p", "needs a sign-in"));
  // Merging says what is missing and only merges what was on screen.
  await team.until(() => rows().length === 2);
  team.$$(".pulls .option")[1].click();
  await team.until(() => team.byText('[role="menuitem"]', "Merge…"));
  team.byText('[role="menuitem"]', "Merge…").click();
  await team.until(() => /Not done yet: lint/.test(team.$(".dialog-text")?.textContent));
  team.$(".dialog .primary").click();
  await team.until(() => sent("actOnPull").length);
  assert.deepEqual(sent("actOnPull")[0], { id: 0, remote: "origin", number: 1, head: "c".repeat(40), step: { do: "merge", way: "squash", tidy: true, wait: true } });
  // The new ones: one failure is named and does not stop the other.
  await team.until(() => team.byText(".dialog .primary", "New pull request…"));
  team.byText(".dialog .primary", "New pull request…").click();
  await team.until(() => team.byText(".dialog-title", "New pull requests for topic"));
  assert.match(team.$(".dialog-text").textContent, /Three: topic is the default branch/);
  assert.deepEqual(team.$$(".repo-chips label").map((chip) => chip.textContent), ["One", "Two"]);
  assert.equal(team.$(".dialog .primary").textContent, "Push and open");
  assert.deepEqual([team.$('.dialog input:not([type="checkbox"])').value, team.$(".dialog textarea").value], ["Add search", "People asked for it"]);
  team.$(".dialog .primary").click();
  await team.until(() => /Opened 1 pull request\s*Two: Try later/.test(team.$(".notice")?.textContent));
  assert.deepEqual(sent("sync").map((s) => s.action), ["push", "push"]);
  assert.deepEqual(sent("createPull")[0].new, { title: "Add search", body: "People asked for it", source: "topic", target: "main", draft: false, workItems: [] });
  // Those that belong together link to each other.
  refuseFirst = false;
  open();
  await team.until(() => team.byText(".dialog .primary:enabled", "New pull request…"));
  team.byText(".dialog .primary", "New pull request…").click();
  await team.until(() => team.byText(".dialog-title", "New pull requests for topic"));
  team.$(".dialog .primary").click();
  await team.until(() => sent("actOnPull").length === 3);
  assert.match(sent("actOnPull")[2].step.body, /People asked for it\n\nBelongs together with:\n- .*pull\/1\d\n- .*pull\/1\d/);
  await team.until(() => /Opened 2 pull requests/.test(team.$(".notice")?.textContent));
  team.w.close();
}
// A new version waits for a restart. Messages survive that, and what would be lost is asked about.
{
  let version = null, fails = "Git is still working.", installs = 0, forgotten = 0;
  const native = {
    find_update: () => version,
    forget_update: () => void forgotten++,
    install_update: () => {
      installs++;
      if (fails) throw fails;
    },
  };
  const files = [{ name: "a.txt", code: "M", staged: false, unstaged: true }];
  const answers = { branches: () => ({ main: "trunk", list: [] }), discard: () => ({ before: [], after: [] }) };
  const app = await reopen(null, ["/src/One"], [], { native, answers, status: { files } });
  const choose = async (text) => {
    app.press("k", { metaKey: true });
    await app.until(() => app.$(".palette .finder input"));
    app.type(app.$(".palette .finder input"), text);
    await app.until(() => app.byText(".palette .option", text));
    app.byText(".palette .option", text).click();
  };
  const notice = (text) => app.until(() => app.$(".notice:not(.leaving)")?.textContent.includes(text));
  const button = () => app.byText(".topbar button", "Restart to update");
  await app.until(() => app.$("[data-summary]"));
  app.type(app.$("[data-summary]"), "Half a message");
  await choose("Check for Updates");
  await notice("up to date");
  assert.equal(button(), undefined);
  version = "0.2.0";
  await choose("Check for Updates");
  await notice("0.2.0 is ready");
  button().click();
  await notice("Git is still working");
  assert.equal(installs, 1);
  assert.ok(!button().disabled, "It can be tried again");
  // Undoing a discard only works until the restart.
  await choose("Discard All Changes");
  await app.until(() => app.byText('[role="dialog"] button:enabled', "Discard changes"));
  assert.ok(!app.heard.some(([cmd]) => cmd === "discard"), "It asks first");
  app.byText('[role="dialog"] button', "Discard changes").click();
  await notice("Undo");
  button().click();
  await app.until(() => /no longer be undone.*One/.test(app.$('[role="dialog"]')?.textContent));
  assert.equal(installs, 1);
  app.byText('[role="dialog"] button', "Cancel").click();
  await app.until(() => !app.$('[role="dialog"]'));
  // The settings offer the same, and save your name before they restart.
  const setting = (text) => app.byText(".prefs .setting button:enabled", text);
  app.press(",", { metaKey: true });
  await app.until(() => app.$('[data-tab="commits"]'));
  app.$('[data-tab="commits"]').click();
  await app.until(() => app.$("#setting-name"));
  app.type(app.$("#setting-name"), "Maya");
  app.$('[data-tab="tools"]').click();
  await app.until(() => setting("Restart to update"));
  assert.match(app.$(".prefs").textContent, /0\.2\.0 is ready/);
  setting("What’s new").click();
  await app.until(() => app.heard.some(([cmd, args]) => cmd === "browse" && args.url.endsWith("/releases/tag/v0.2.0")));
  setting("Restart to update").click();
  const confirm = () => app.$$('[role="dialog"] button:enabled').find((found) => found.textContent === "Restart");
  await app.until(() => /no longer be undone/.test(confirm()?.closest('[role="dialog"]').textContent));
  assert.equal(installs, 1);
  assert.ok(!app.heard.some(([cmd]) => cmd === "saveIdentity"));
  fails = null;
  confirm().click();
  await app.until(() => installs === 2);
  assert.equal(app.heard.find(([cmd]) => cmd === "saveIdentity")?.[1].identity.name, "Maya");
  assert.equal(forgotten, 0);
  const drafts = app.w.localStorage.getItem("mergedeck.drafts");
  app.w.close();
  const after = await reopen(null, ["/src/One"], [], { native, drafts, settings: { updates: false }, status: { files } });
  await after.until(() => after.$("[data-summary]")?.value === "Half a message");
  await after.until(() => forgotten === 1);
  after.w.close();
}
// Cloning finds repositories by a part of their name.
{
  const picks = [{ name: "Filo/api", url: "https://dev.azure.com/o/Filo/_git/api", site: "Azure DevOps" }, { name: "me/web", url: "https://github.com/me/web.git", site: "GitHub" }];
  const finder = await reopen(null, ["/src/One"], [], { answers: { cloneable: () => picks } });
  await finder.until(() => finder.$(".pane"));
  finder.press("o", { metaKey: true, shiftKey: true });
  await finder.until(() => /part of a name/.test(finder.$(".dialog input")?.placeholder));
  assert.equal(finder.$(".dialog .option"), null);
  finder.type(finder.$(".dialog input"), "filo ap");
  await finder.until(() => finder.$$(".dialog .option").length === 1);
  finder.$(".dialog .option").click();
  await finder.until(() => finder.$(".dialog input").value === picks[0].url && !finder.$(".dialog .option"));
  finder.w.close();
}
// A folder without Git leads to creating a repository there.
gaps.press("o", { metaKey: true });
await gaps.until(() => gaps.byText(".adding button:enabled", "Use this folder"));
gaps.byText(".adding button", "Use this folder").click();
await gaps.until(() => /Create/.test(gaps.$('[role="dialog"]')?.textContent));
await damaged.until(() => damaged.$('.welcome [role="alert"]'));
assert.match(damaged.$(".welcome").textContent, /Cannot read projects/);
// An unfinished rebase says where it is and cannot continue with conflicts.
await stuck.until(() => stuck.$(".operation"));
assert.match(stuck.$(".operation").textContent, /Rebasing topic onto main \(2 of 3\).*1 file left/);
assert.ok(stuck.byText(".operation button", "Continue").disabled);
assert.equal(stuck.$(".commit"), null);
// Every conflict gets its own answer, and only then the file can be resolved.
await stuck.until(() => stuck.$$(".clash").length === 2);
assert.match(stuck.$(".fold").textContent, /Show 44 lines/);
const sides = (i) => [...stuck.$$(".clash")[i].querySelectorAll(".clash-side")];
assert.deepEqual(sides(0).map((s) => s.getAttribute("aria-label")), ["Keep main", "Keep topic"]);
const resolveFile = () => stuck.byText(".resolve button", "Resolve file");
stuck.press("Enter", {}, sides(0)[1]);
await stuck.until(() => /1 of 2 conflicts decided/.test(stuck.$(".resolve").textContent));
assert.deepEqual(sides(0).map((s) => s.getAttribute("aria-pressed")), ["false", "true"]);
assert.ok(resolveFile().disabled);
stuck.$$(".clash header button")[1].click();
await stuck.until(() => !resolveFile().disabled);
resolveFile().click();
await stuck.until(() => /Resolved a.txt/.test(stuck.$(".notice")?.textContent));
const resolved = stuck.heard.find(([cmd]) => cmd === "resolveWith")[1];
assert.deepEqual(plain(resolved), { id: 0, file: "a.txt", tag: "c1", choices: ["theirs", "both"] });
stuck.byText(".notice button", "Undo").click();
await stuck.until(() => stuck.heard.some(([cmd]) => cmd === "reopen"));
// Merging starts in the branch menu, stops at the conflicts and ends once every file is decided.
const merging = { files: [], operation: null, head: "f".repeat(40) };
const conflicted = (name, conflicts) => ({ name, code: "Conflict", staged: false, unstaged: true, conflicts });
const join = await reopen(null, ["/src/One"], [], {
  answers: {
    branches: () => ({
      main: "trunk",
      list: [{ name: "trunk", time: 2 }, { name: "topic", time: 1 }, { name: "trunk", remote: "origin", time: 2 }, { name: "topic", remote: "origin", time: 1 }],
    }),
    compare: ({ other }) => (/trunk/.test(other) ? { hash: "", ahead: 1, behind: 0, conflicts: [] } : { hash: "", ahead: 1, behind: 2, conflicts: ["b.txt", "c.bin"] }),
    status: () => statusOf("trunk", merging.files, { upstream: null, remotes: [], operation: merging.operation, head: merging.head }),
    merge() {
      merging.files = [{ name: "a.txt", code: "M", staged: true, unstaged: false }, conflicted("b.txt", 2), conflicted("c.bin")];
      merging.operation = { kind: "merge", name: "Merge branch 'topic' into trunk", branch: null, step: 0, total: 0 };
    },
    resolve: () => void merging.files.pop(),
    finish() {
      Object.assign(merging, { files: [], operation: null, head: "e".repeat(40) });
      return "f".repeat(40);
    },
  },
});
await join.until(() => /Nothing to commit/.test(join.$(".pane")?.textContent));
// The same menu creates a branch.
join.$(".segment.branch-name").click();
await join.until(() => join.byText(".menu-foot .option", "New branch…"));
join.byText(".menu-foot .option", "New branch…").click();
await join.until(() => join.$(".new-branch"));
const naming = join.$(".new-branch input");
const createBranch = () => join.$(".new-branch .primary");
join.type(naming, "topic");
await join.until(() => /topic already exists/.test(join.$(".new-branch").textContent));
assert.ok(createBranch().disabled);
join.type(naming, "my new idea");
await join.until(() => naming.value === "my-new-idea" && !createBranch().disabled);
join.$('.new-branch [aria-label="Close"]').click();
await join.until(() => !join.$('[role="dialog"]'));
join.$(".segment.branch-name").click();
await join.until(() => join.byText(".menu-foot .option", "Merge a branch into trunk…"));
join.byText(".menu-foot .option", "Merge a branch").click();
// A dialog has the other branches, and the outcome of the picked one.
const branchRows = () => join.$$(".merge [role=option]").map((row) => row.title);
await join.until(() => /2 files will have conflicts/.test(join.$(".merge")?.textContent));
assert.match(join.$(".merge h2").textContent, /^Merge into trunk/);
assert.deepEqual(branchRows(), ["topic", "origin/trunk", "origin/topic"]);
const searching = join.$(".merge input");
searching.dispatchEvent(new join.w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
await join.until(() => join.$(".merge .file.on").title === "origin/trunk");
await join.until(() => /already has everything from origin\/trunk/.test(join.$(".merge").textContent));
assert.ok(join.$(".merge .primary").disabled);
join.type(searching, "nothing");
await join.until(() => /Nothing matches/.test(join.$(".merge").textContent));
assert.ok(join.$(".merge .primary").disabled);
join.type(searching, "topic");
await join.until(() => join.$(".merge .file.on")?.title === "topic" && !join.$(".merge .primary").disabled);
join.$('[role="dialog"] .primary').click();
// The first conflict is open, not the first file.
await join.until(() => join.$(".operation") && /b\.txt/.test(join.$(".file.on")?.textContent) && join.$(".clash"));
const waiting = () => join.$$(".operation li").map((li) => li.textContent);
assert.deepEqual(waiting(), ["b.txt2 conflicts", "c.binChoose a side"]);
const finishMerge = () => join.byText(".operation button", "Commit merge");
assert.ok(finishMerge().disabled);
// Saving the file in an editor is enough.
merging.files[1].conflicts = 0;
join.w.dispatchEvent(new join.w.Event("focus"));
await join.until(() => waiting()[0] === "b.txtResolved");
assert.ok(finishMerge().disabled);
join.$$(".operation li button")[2].click();
await join.until(() => join.byText(".pane .conflict button:enabled", "Use topic"));
join.byText(".pane .conflict button", "Use topic").click();
await join.until(() => finishMerge() && !finishMerge().disabled);
finishMerge().click();
await join.until(() => join.heard.some(([cmd, args]) => cmd === "finish" && args.action === "continue"));
// What was before the merge is one click away.
await join.until(() => /Committed the merge/.test(join.$(".notice:not(.leaving)")?.textContent));
join.byText(".notice:not(.leaving) button", "Undo").click();
await join.until(() => join.heard.some(([cmd]) => cmd === "moveBack"));
assert.deepEqual(plain(join.heard.find(([cmd]) => cmd === "moveBack")[1]), { id: 0, from: "e".repeat(40), to: "f".repeat(40), how: "files" });
// Reverting and moving commits can stop at a conflict too. That leads to it instead of staying in the history.
for (const [cmd, item, kind] of [["revert", "Revert changes", "revert"], ["rewrite", "Move down", "rebase"]]) {
  const now = { files: [], operation: null };
  const commits = ["Newer work", "Older work"].map((title, i) => ({ hash: "abc" + i, parents: 1, author: "A", email: "", time: 1, tags: [], title }));
  const past = await reopen(null, ["/src/One"], [], {
    answers: {
      status: () => statusOf("trunk", now.files, { upstream: null, remotes: [], operation: now.operation }),
      history: () => ({ commits, local: ["abc0", "abc1"], more: false }),
      details: () => ({ files: [], message: "Newer work", committer: "A", email: "", time: 1 }),
      [cmd]() {
        now.files = [{ ...conflicted("b.txt"), lacking: "theirs" }];
        now.operation = { kind, name: "Newer work", branch: null, step: 0, total: 0 };
      },
    },
  });
  await past.until(() => /Nothing to commit/.test(past.$(".pane")?.textContent));
  past.byText(".tabs button", "History").click();
  await past.until(() => past.$$(".entry").length === 2);
  past.$(".entry").dispatchEvent(new past.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await past.until(() => past.byText('[role="menuitem"]', item));
  past.byText('[role="menuitem"]', item).click();
  await past.until(() => past.$(".operation") && past.$(".file.on")?.textContent.includes("b.txt"));
  // One side deleted the file, so the choice is whether it stays.
  await past.until(() => /This file does not exist on/.test(past.$(".pane .conflict")?.textContent));
  past.byText(".pane .conflict button", "Leave the file out").click();
  await past.until(() => past.heard.some(([cmd, args]) => cmd === "resolve" && args.side === "theirs"));
  past.w.close();
}
// When the branches can't be read, merging and deleting say so.
let unreadable = false;
const saved = { remotes: [], ignore: "dist/\n", person: { name: "", email: "" } };
const lost = await reopen(null, ["/src/One"], [], {
  answers: {
    branches() {
      if (unreadable) throw "Cannot read the branches";
      return { main: "trunk", list: [{ name: "trunk", time: 2 }, { name: "topic", time: 1 }] };
    },
    compare: () => ({ hash: "", ahead: 1, behind: 2, conflicts: [] }),
    history: () => ({ commits: [{ hash: "abc", parents: 1, author: "A", email: "", time: 1, tags: [], title: "Later work" }], local: [], more: false }),
    details: () => ({ files: [], message: "Later work", committer: "A", email: "", time: 1 }),
    config: () => ({ ...saved, global: saved.person, lfs: { installed: false, patterns: [] } }),
  },
});
await lost.until(() => /Nothing to commit/.test(lost.$(".pane")?.textContent));
const refused = () => /Cannot read the branches/.test(lost.$(".notice:not(.leaving)")?.textContent);
const topicMenu = async (text) => {
  lost.$(".segment.branch-name").click();
  await lost.until(() => lost.$('[aria-label="More for topic"]'));
  lost.$('[aria-label="More for topic"]').click();
  await lost.until(() => lost.byText('[role="menuitem"]', text));
  return lost.byText('[role="menuitem"]', text);
};
const erase = await topicMenu("Delete…");
unreadable = true;
erase.click();
await lost.until(refused);
lost.$('.notice [aria-label="Dismiss"]').click();
await lost.until(() => !refused());
unreadable = false;
(await topicMenu("Compare")).click();
await lost.until(() => lost.byText("button.primary:enabled", "Merge"));
unreadable = true;
lost.byText("button.primary", "Merge").click();
await lost.until(refused);
unreadable = false;
// Saving settings also sends what they were at first, so changes made elsewhere stay.
lost.press("k", { metaKey: true });
await lost.until(() => lost.$(".palette .finder input"));
lost.type(lost.$(".palette .finder input"), "Repository Settings");
await lost.until(() => lost.byText(".palette .option", "Repository Settings"));
lost.byText(".palette .option", "Repository Settings").click();
await lost.until(() => lost.byText('[role="dialog"] [role="tab"]', "Ignored files"));
lost.byText('[role="dialog"] [role="tab"]', "Ignored files").click();
await lost.until(() => lost.$('[role="dialog"] textarea'));
lost.type(lost.$('[role="dialog"] textarea'), "logs/\n");
lost.$('[role="dialog"] .primary').click();
const saving = () => lost.heard.find(([cmd]) => cmd === "saveConfig")?.[1];
await lost.until(saving);
assert.deepEqual(plain(saving().config), { ...saved, ignore: "logs/\n" });
assert.equal(saving().opened.ignore, "dist/\n");
for (const { w } of [back, gaps, damaged, stuck, join, lost]) w.close();
console.log("Desktop interactions passed");
