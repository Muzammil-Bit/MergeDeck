import assert from "node:assert/strict";
import { boot, driver } from "./boot.mjs";
import {
  closePane,
  createWorkspace,
  geometry,
  leaves,
  move,
  show,
  validWorkspace,
} from "../src/app/workspace.ts";

// Layout rules.
{
  const ids = (w) => leaves(w.root).map((p) => p.id);
  const a = createWorkspace(1);
  assert.deepEqual(ids(show(a, 2)), [2]);
  const b = move(a, 2, 0, "right");
  assert.deepEqual([ids(b), b.focus], [[1, 2], 1]);
  assert.equal(show(b, 1).focus, 0);
  assert.deepEqual(ids(move(b, 2, 0, "center")), [2, 1]);
  assert.deepEqual(ids(move(b, 2, 0, "top")), [2, 1]);
  assert.equal(move(b, 2, 0, "top").root.axis, 2);
  assert.equal(move(b, 1, 0, "left"), null);
  assert.deepEqual(ids(closePane(b, 1)), [1]);
  assert.equal(closePane(a, 0), null);
  const c = move(b, 3, 1, "bottom");
  const { panes, minimum } = geometry(c.root, { width: 1000, height: 800 });
  assert.deepEqual(minimum, { width: 600, height: 400 });
  assert.deepEqual(panes[2].style, {
    left: "50%",
    top: "50%",
    width: "50%",
    height: "50%",
  });
  assert.ok(validWorkspace(c, [1, 2, 3]));
  assert.ok(!validWorkspace(c, [1, 2]));
  for (const bad of [null, {}, { root: null }, { ...c, focus: 9 }, { root: 5 }])
    assert.ok(!validWorkspace(bad, [1, 2, 3]));
}

// The sample project.
const w = boot().window;
const d = w.document;
const { $, $$, until, type, press, byText } = driver(w);
const wait = () => new Promise((r) => setTimeout(r, 60));
const panes = () => $$(".pane").map((p) => p.getAttribute("aria-label"));
const active = () => $(".pane.active").getAttribute("aria-label");
const row = (name) => $$(".repo").find((r) => r.querySelector("b").textContent === name);
const pick = (name) => row(name).querySelector("button").click();
const branchIn = (name) => row(name).querySelector("button").title.split("\n")[1];
const shift = (name) =>
  row(name).querySelector("button").dispatchEvent(new w.MouseEvent("click", { bubbles: true, shiftKey: true }));
const button = (label) => $(`[aria-label="${label}"]`);
await until(() => $$("[data-repo]").length === 3 && $(".line"));
assert.equal($(".repo kbd").textContent, "Ctrl+Alt+1");
await until(() => row("Mobile app").querySelector(".meta b")?.textContent === "4");
assert.equal($(".branches b").textContent, "feature/scan-history");
// Every repository names its branch, also when the others are on the same one.
assert.equal(row("Admin panel").querySelector(".branch").textContent, "feature/scan-history");
assert.equal(row("Landing page").querySelector(".branch").textContent, "main");
assert.equal($(".every .branch").textContent, "2 branches");
assert.equal($(".every.on"), null, "One repository at a time is where people start");
// Every repository has an avatar, and neighbours never share a colour.
const tones = $$(".repo .avatar").map((el) => el.style.getPropertyValue("--tone"));
assert.equal(tones.length, 3);
assert.equal(new Set(tones).size, 3);
assert.deepEqual(panes(), ["Admin panel"]);

// Every repository keeps its own place and its own draft.
type($(".commit input"), "Admin draft");
press("2", { metaKey: true, altKey: true, code: "Digit2" });
await until(() => panes()[0] === "Mobile app");
assert.equal($(".commit input").value, "");
assert.equal($(".repos").style.getPropertyValue("--at"), String($$(".repo").indexOf(row("Mobile app"))), "The highlight is behind the open repository");
$('.file[title="lib/router.dart"]').click();
await until(() => $(".head").textContent.includes("router.dart"));
type($(".commit input"), "Mobile draft");
pick("Admin panel");
await until(() => $(".commit input").value === "Admin draft");
pick("Mobile app");
await until(() => $(".commit input").value === "Mobile draft");
assert.match($(".head").textContent, /router\.dart/);
press("ArrowDown", {}, $(".list"));
await until(() => $(".head").textContent.includes("pubspec.yaml"));
press("9", { metaKey: true, altKey: true, code: "Digit9" });
assert.deepEqual(panes(), ["Mobile app"]);

// Part of a file can be staged, and the file says so.
pick("Admin panel");
const table = 'input[aria-label="Include src/pages/products/ProductTable.tsx"]';
await until(() => $(table)?.indeterminate);
$('.file[title$="ProductTable.tsx"]').click();
await until(() => $$(".hunk-stage").length === 2);
assert.deepEqual($$(".hunk-stage").map((b) => b.checked), [true, false]);
assert.equal($$(".hunk.staged").length, 1);
$$(".hunk-stage")[1].click();
await until(() => $(table).checked && !$(table).indeterminate);
// The diff follows a moment after the file list.
await until(() => $$(".hunk-stage").every((b) => b.checked));
assert.equal($$(".hunk-stage").length, 2);
const settled = () => until(() => !$('.filter-row input[aria-disabled], .commit .primary:disabled'));
await settled();
button("Include all files").click();
await until(() => $$(".file input").every((b) => b.checked));
await settled();
$(".commit .primary").click();
await until(() => $(".empty")?.textContent.includes("No local changes"));
assert.equal(row("Admin panel").querySelector(".meta").textContent, "↑2");
$$(".tabs button")[1].click();
await until(() => $(".entry.on")?.textContent.includes("Admin draft"));
await until(() => $$('[aria-label="Files in this commit"] .file').length === 2 && $(".files-diff .line"));
$$(".tabs button")[0].click();
await until(() => !$(".entry"));

// Split panes follow the focus.
shift("Mobile app");
await until(() => panes().length === 2);
assert.deepEqual([panes(), active()], [["Admin panel", "Mobile app"], "Mobile app"]);
assert.equal($(".commit input").value, "Mobile draft");
$$(".pane")[0].dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }));
await until(() => active() === "Admin panel");
assert.match($(".branch-name").title, /Admin panel/);
// What is ticked in the other pane is not in this commit.
await until(() => $$(".pane")[1].matches(".apart") && !$$(".pane")[0].matches(".apart"));
shift("Landing page");
await until(() => panes().length === 3);
button("Close Landing page").click();
await until(() => panes().length === 2);
press("ArrowRight", {}, $('.viewport [role="separator"]'));
await until(() => $(".slot").style.width === "54%");
$('.viewport [role="separator"]').dispatchEvent(new w.MouseEvent("dblclick", { bubbles: true }));
await until(() => $(".slot").style.width === "50%");
// No room for another pane, so the layout stays and Merge Deck says why.
w.resizeEditor(620, 390);
await wait();
shift("Landing page");
await until(() => $(".notice"));
assert.match($(".notice").textContent, /300 × 200/);
assert.equal(panes().length, 2);
button("Dismiss").click();
w.resizeEditor(1440, 900);
await wait();

// Drag and drop. jsdom has no layout, so give the panes a fixed place starting at (1000, 1000).
w.Element.prototype.getBoundingClientRect = function () {
  let r = { left: 0, top: 0, width: 0, height: 0 };
  if (this.classList.contains("slot")) {
    const { left, top, width, height } = this.style;
    r = {
      left: 1000 + 4 * parseFloat(left),
      top: 1000 + 4 * parseFloat(top),
      width: 4 * parseFloat(width),
      height: 4 * parseFloat(height),
    };
  }
  return { ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height };
};
function mouse(kind, el, x, y) {
  el.dispatchEvent(
    new w.MouseEvent(kind, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }),
  );
}
// Expects the zone of the preview, "blocked" where nothing fits, or null outside of every pane.
async function drag(source, x, y, expected) {
  const preview = () =>
    $(".dropzone")?.dataset.zone ?? (d.documentElement.dataset.drag === "blocked" ? "blocked" : null);
  mouse("mousedown", source, 500, 500);
  mouse("mousemove", d, 520, 520);
  await until(() => $(".dragchip"));
  mouse("mousemove", d, x, y);
  // The chip follows the pointer, so its place tells that the move has been drawn.
  await until(() => $(".dragchip").parentElement.style.transform.startsWith(`translate3d(${x - 500}px, ${y - 500}px`));
  // The preview follows a moment after the chip. Give a wrong one the time to show up.
  if (expected) await until(() => preview() === expected);
  else await wait();
  assert.equal(preview(), expected);
  const target = $(".dropzone")?.style.cssText;
  mouse("mouseup", d, x, y);
  await until(() => !$(".dragchip") && !$(".dropzone"));
  if (target)
    assert.ok(
      $$(".slot").some((s) => s.style.cssText === target),
      "The drop lands where the preview was",
    );
}
const handle = (name) => $(`.pane[aria-label="${name}"] .head`);
const source = (name) => row(name).querySelector("button");
await drag(source("Landing page"), 1100, 1390, "bottom");
assert.deepEqual(panes(), ["Admin panel", "Landing page", "Mobile app"]);
await drag(handle("Mobile app"), 1100, 1100, "center");
assert.deepEqual(panes(), ["Mobile app", "Landing page", "Admin panel"]);
await drag(handle("Landing page"), 1390, 1200, "right");
assert.deepEqual(panes(), ["Mobile app", "Admin panel", "Landing page"]);
await drag(handle("Mobile app"), 700, 700, null);
assert.equal(panes().length, 3);
w.resizeEditor(610, 900);
await wait();
// Too narrow for three columns.
await drag(handle("Mobile app"), 1390, 1200, "blocked");
await until(() => /Not enough room/.test($(".notice")?.textContent));
w.resizeEditor(1440, 900);
await wait();

// Create one branch everywhere. Spaces become dashes.
press("b", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "feature/new idea");
await until(() => byText(".option", "in all 3"));
byText(".option", "in all 3").click();
await until(() => /Leave my changes on /.test($(".dialog .choice")?.textContent));
$$(".dialog .choice input")[1].click();
$(".dialog .primary").click();
await until(() => ["Admin panel", "Mobile app", "Landing page"].every((name) => branchIn(name) === "feature/new-idea"));
await until(() => $(".sync b").textContent === "Publish branch" && !$(".popup"));
$(".sync button").click();
await until(() => $(".sync b").textContent === "Fetch");

// Find a repository inside a project, and one outside of any project.
press("t", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "dotf");
await until(() => $$(".popup .options .option").length === 1);
press("Enter", {}, $(".popup input"));
await until(() => $(".project b").textContent === "Dotfiles");
assert.equal($(".repos"), null);
assert.deepEqual(panes(), ["Dotfiles"]);
press("t", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "landing");
await until(() => byText(".options .option", "Halal Scanner"));
byText(".options .option", "Halal Scanner").click();
await until(() => active() === "Landing page");
// The split is still there after the detour.
assert.equal(panes().length, 3);

// The open project shows its repositories in the menu. It stays folded once somebody folds it.
press("t", { metaKey: true });
await until(() => $$(".popup .members .option").length === 3);
assert.match($(".popup .option.current").textContent, /Landing page/);
$(".popup .unfold").click();
await until(() => !$(".popup .members"));
assert.match($(".popup .option.current").textContent, /Halal Scanner/);
press("t", { metaKey: true });
await until(() => !$(".popup"));
press("t", { metaKey: true });
await until(() => $(".popup .unfold"));
assert.equal($(".popup .members"), null);
press("ArrowRight", {}, $(".popup .line-option .option"));
await until(() => $$(".popup .members .option").length === 3);
// The name of a project opens all of its repositories together. One of them opens alone.
$(".popup .line-option .option").click();
await until(() => $(".every.on") && !$(".popup"));
press("t", { metaKey: true });
await until(() => $(".popup .members"));
byText(".popup .members .option", "Landing page").click();
await until(() => !$(".every.on") && active() === "Landing page" && !$(".popup"));

// Editing a project changes the list. Removing it keeps the repositories.
press("t", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "edit");
await until(() => byText(".option", "Edit Halal Scanner"));
byText(".option", "Edit Halal Scanner").click();
await until(() => $(".pick"));
$$(".pick input")[0].click();
await until(() => !$$(".pick input")[0].checked);
$(".dialog .primary").click();
await until(() => $$("[data-repo]").length === 2 && !$(".dialog"));
press("t", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "edit");
await until(() => byText(".option", "Edit Halal Scanner"));
byText(".option", "Edit Halal Scanner").click();
await until(() => byText(".dialog button", "Remove project"));
byText(".dialog button", "Remove project").click();
await until(() => $(".dialog .danger"));
$(".dialog .danger").click();
await until(() => !$(".repos") && !$(".dialog"));
press("t", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "dotf");
await until(() => $$(".popup .options .option").length === 1);
press("Enter", {}, $(".popup input"));
// Reopen before the menu has finished closing. It starts over instead of showing the old search.
for (let i = 0; i < 500 && $(".project b").textContent !== "Dotfiles"; i++) await Promise.resolve();
assert.ok($(".popup") && $(".project b").textContent === "Dotfiles", "The menu is still closing");
press("t", { metaKey: true });
await until(() => $$(".popup .options .option").length === 4);
// Holding Command shows the numbers.
press("Escape", {}, $(".popup input"));
press("Control", { ctrlKey: true });
await until(() => $(".app.keys"));
assert.match($(".branch-name").title, /\(Ctrl\+B\)$/);
d.dispatchEvent(new w.KeyboardEvent("keyup", { key: "Control", bubbles: true }));
await until(() => !$(".app.keys"));
w.close();

// One message commits the selected files of the whole project, and one click pushes them all.
{
  const { window } = boot();
  const { $, $$, until, type, press, byText } = driver(window);
  const row = (name) => $$(".repo").find((r) => r.querySelector("b").textContent === name);
  const meta = (name) => row(name).querySelector(".meta").textContent;
  await until(() => $$("[data-repo]").length === 3 && $(".commit input"));
  type($("[data-summary]"), "Only for the admin panel");
  $(".every button").click();
  // Every changed file is in one list, below the name of its repository.
  await until(() => $$(".file.heading").length === 2);
  assert.deepEqual($$(".file.heading b").map((b) => b.textContent), ["Admin panel", "Mobile app"]);
  assert.equal($$(".file:not(.heading)").length, 6);
  assert.equal($("[data-summary]").value, "", "The message for all of them is a draft of its own");
  $('.file[title="lib/router.dart"]').click();
  await until(() => $(".pane").getAttribute("aria-label") === "Mobile app" && /router\.dart/.test($(".head").textContent));
  assert.ok($(".every.on"), "Looking at a file stays in the list of all of them");
  // The arrows go on in the next repository and step over its heading.
  $('.file[title$="ProductTable.tsx"]').click();
  await until(() => $(".pane").getAttribute("aria-label") === "Admin panel");
  press("ArrowDown", {}, $(".list"));
  await until(() => /history_screen\.dart/.test($(".head").textContent));
  // One filter narrows all of them down.
  type($("[data-filter]"), "pub");
  await until(() => $$(".file:not(.heading)").length === 1 && $$(".file.heading").length === 1);
  assert.equal($(".file mark").textContent, "pub");
  assert.match($(".hidden-files").textContent, /4 ticked files are hidden/);
  press("Escape", {}, $("[data-filter]"));
  await until(() => !$("[data-filter]").value && $$(".file:not(.heading)").length === 6);
  // Everything is ticked until somebody chooses, except in the repository where something is staged already.
  assert.ok(byText(".commit button", "Commit 5 files"));
  const mobile = $$('.file:not(.heading) input').filter((box) => box.checked).map((box) => box.getAttribute("aria-label"));
  assert.equal(mobile.length, 4);
  for (const label of mobile.filter((label) => !label.endsWith("pubspec.yaml"))) {
    await until(() => !$('.tick input[aria-disabled]'));
    $(`input[aria-label="${label}"]`).click();
    await until(() => !$(`input[aria-label="${label}"]`).checked);
  }
  await until(() => byText(".commit button", "Commit 2 files"));
  type($("[data-summary]"), "Add scan history");
  await until(() => !byText(".commit button", "Commit 2 files").disabled);
  byText(".commit button", "Commit 2 files").click();
  await until(() => /Committed in 2 repositories/.test($(".notice")?.textContent));
  assert.deepEqual([meta("Admin panel"), meta("Mobile app"), $("[data-summary]").value], ["↑22", "↑13", ""]);
  // Both commits are one change in the history of the project, and each knows about the other.
  $$(".tabs button")[1].click();
  await until(() => $$(".entry")[0]?.querySelectorAll(".places .avatar").length === 2);
  const titles = $$(".entry").map((e) => e.querySelector(".names > span").textContent);
  assert.deepEqual([titles[0], titles.filter((t) => t === "Add scan history").length], ["Add scan history", 1]);
  $$(".entry")[0].click();
  await until(() => $(".also button"));
  const [here, there] = [$(".pane").getAttribute("aria-label"), $(".also button").textContent];
  assert.notEqual(here, there);
  $(".also button").click();
  await until(() => $(".pane").getAttribute("aria-label") === there && $(".also button")?.textContent === here);
  $$(".tabs button")[0].click();
  await until(() => $(".every.on") && $$(".file.heading").length === 2);
  // Back in one repository, its own message is still there.
  row("Admin panel").querySelector("button").click();
  await until(() => !$(".every.on") && $("[data-summary]").value === "Only for the admin panel");
  type($("[data-summary]"), "");
  await until(() => $("[data-summary]").value === "");
  row("Mobile app").querySelector("button").click();
  await until(() => $(".last button"));
  $(".last button").click();
  // The commit would end up among the other changes.
  const agree = async (title, silent) => {
    await until(() => $(".dialog .primary:enabled") && $(".dialog").textContent.includes(title));
    if (silent) byText(".dialog label", "Do not ask again").querySelector("input").click();
    $(".dialog .primary").click();
    await until(() => !$(".dialog"));
  };
  await agree("Undo “Add scan history”?");
  await until(() => /Took back “Add scan history”/.test($(".notice")?.textContent) && $(".commit input").value === "Add scan history");
  assert.equal(meta("Mobile app"), "4");
  byText(".notice button", "Undo").click();
  await until(() => meta("Mobile app") === "↑13" && $(".commit input").value === "");
  await until(() => !$(".sync button").disabled);
  press("k", { metaKey: true });
  await until(() => $(".palette input"));
  type($(".palette input"), "push all");
  await until(() => $(".palette .option b")?.textContent === "Push All");
  press("Enter", {}, $(".palette input"));
  await until(() => meta("Admin panel") === "2" && meta("Mobile app") === "3");
  // Discarding asks until somebody turns the question off, and can be undone either way.
  const menuOf = async (el, item) => {
    el.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await until(() => byText('[role="menuitem"]', item));
    byText('[role="menuitem"]', item).click();
  };
  await until(() => !$('.filter-row input[aria-disabled]'));
  for (const asks of [true, false]) {
    await menuOf($('.file[title="lib/router.dart"]'), asks ? "Discard changes…" : "Discard changes");
    if (asks) await agree("Discard", true);
    await until(() => /Discarded changes to router.dart/.test($(".notice")?.textContent) && !$('.file[title="lib/router.dart"]'));
    assert.equal($('[role="dialog"]'), null);
    byText(".notice button", "Undo").click();
    await until(() => $('.file[title="lib/router.dart"]') && !$(".notice"));
  }
  await until(() => $(".last button") === null);

  // The palette finds actions, repositories and branches, and Enter takes the first match.
  const find = async (text, expected) => {
    press("k", { metaKey: true });
    await until(() => $(".palette input"));
    type($(".palette input"), text);
    await until(() => $(".palette .option b")?.textContent === expected);
    press("Enter", {}, $(".palette input"));
    await until(() => !$(".palette"));
  };
  await find("admin", "Admin panel");
  await until(() => $(".pane.active").getAttribute("aria-label") === "Admin panel");
  await find("devel", "develop");
  await agree("Switch to develop");
  await until(() => row("Admin panel").querySelector("button").title.endsWith("develop"));
  await find("go sum", "Go to Summary");
  await until(() => window.document.activeElement === $(".commit input"));
  row("Mobile app").querySelector("button").click();
  await until(() => $(".pane.active").getAttribute("aria-label") === "Mobile app");

  // The history can be searched, and narrowed down to one file.
  const entries = () => $$(".entry").map((e) => e.querySelector(".names > span").textContent);
  $$(".tabs button")[1].click();
  await until(() => entries().length === 3);
  // Every commit shows who made it.
  assert.ok($$(".entry").every((e) => /^\S{1,2}$/.test(e.querySelector(".person").textContent)));
  press("l", { metaKey: true });
  await until(() => window.document.activeElement === $("[data-search]"));
  type($("[data-search]"), "TORCH");
  await until(() => String(entries()) === "Add torch button to scanner");
  type($('input[aria-label="Find commits"]'), "nothing like it");
  await until(() => /No commits found/.test($(".side .empty")?.textContent));
  // The pane says what to do next.
  assert.match($(".pane.active .empty").textContent, /Nothing in the history matches “nothing like it”/);
  byText(".pane.active .empty button", "Clear search").click();
  await until(() => entries().length === 3 && !$("[data-search]")?.value);
  const file = $('[aria-label="Files in this commit"] .file');
  file.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await until(() => byText('[role="menuitem"]', "Show its history"));
  byText('[role="menuitem"]', "Show its history").click();
  await until(() => /History of pubspec.yaml/.test($(".side .all")?.textContent) && entries().length === 1);
  $('[aria-label="Show all commits"]').click();
  await until(() => entries().length === 3);
  $$(".tabs button")[0].click();
  // The sync button is about what is on screen: this repository, or all of them.
  assert.equal($(".sync b").textContent, "Fetch");
  press("0", { metaKey: true, altKey: true });
  await until(() => $(".every.on") && !$(".sync button").disabled);
  $(".sync button").click();
  await until(() => /^Pull \d+$/.test($(".sync b").textContent));
  $(".sync button").click();
  await until(() => $(".sync b").textContent === "Up to date");
  press("0", { metaKey: true, altKey: true });
  await until(() => !$(".every.on"));
  window.close();
}

// Without a project there is nothing to take a repository out of, and its menu has no line in that place.
{
  const { window } = boot();
  const { $, $$, until, press, byText } = driver(window);
  await until(() => $$("[data-repo]").length === 3);
  press("t", { metaKey: true });
  await until(() => byText(".options .option", "Dotfiles"));
  byText(".options .option", "Dotfiles").click();
  await until(() => $(".project b").textContent === "Dotfiles" && !$(".popup"));
  press("t", { metaKey: true });
  await until(() => byText(".options .option", "Dotfiles"));
  byText(".options .option", "Dotfiles").dispatchEvent(
    new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  const remove = () => byText('[role="menuitem"]', "Remove repository");
  await until(remove);
  assert.match(remove().previousElementSibling.textContent, /Repository settings/);
  window.close();
}

// Leaving out a single line keeps every other file in the commit.
{
  const { window } = boot();
  const { $, $$, until } = driver(window);
  await until(() => $$("[data-repo]").length === 3);
  $$("[data-repo] button")[1].click();
  await until(() => $(".pane").getAttribute("aria-label") === "Mobile app" && $("[data-line]"));
  const boxes = () => $$(".file .tick input");
  const idle = () => !$('.filter-row input[aria-disabled]');
  await until(() => boxes().length === 4 && boxes().every((box) => box.checked) && idle());
  boxes()[1].click();
  await until(() => !boxes()[1].checked && idle());
  assert.equal($$(".file.on").length, 1, "Ticking a file selects only that one");
  $$(".file")[0].click();
  await until(() => $$(".file")[0].matches(".on") && $$(".line.staged").length > 1);
  $("[data-line]").dispatchEvent(new window.MouseEvent("pointerdown", { bubbles: true, button: 0 }));
  window.document.dispatchEvent(new window.MouseEvent("pointerup", { bubbles: true }));
  await until(() => boxes()[0].indeterminate && idle());
  assert.deepEqual(boxes().map((box) => box.checked || box.indeterminate), [true, false, true, true]);
  window.close();
}
console.log("Workspace interactions passed");
