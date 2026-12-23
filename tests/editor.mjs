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
const button = (label) => $(`[aria-label="${label}"]`);
await until(() => $$(".repo").length === 3 && $(".line"));
await until(() => row("Mobile app").querySelector(".meta b")?.textContent === "4");
assert.equal(row("Admin panel").querySelector(".branch").textContent, "feature/scan-history");
assert.equal(row("Landing page").querySelector(".branch").textContent, "main");
// Every repository has an avatar, and neighbours never share a colour.
const tones = $$(".repo .avatar").map((el) => el.style.getPropertyValue("--tone"));
assert.equal(tones.length, 3);
assert.equal(new Set(tones).size, 3);
assert.deepEqual(panes(), ["Admin panel"]);

// Every repository keeps its own place and its own draft.
type($(".commit input"), "Admin draft");
press("2", { metaKey: true });
await until(() => panes()[0] === "Mobile app");
assert.equal($(".commit input").value, "");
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
press("9", { metaKey: true });
assert.deepEqual(panes(), ["Mobile app"]);

// Part of a file can be staged, and the file says so.
pick("Admin panel");
const table = 'input[aria-label="Include src/pages/products/ProductTable.tsx"]';
await until(() => $(table)?.indeterminate);
$('.file[title$="ProductTable.tsx"]').click();
await until(() => $$(".hunk-stage").length === 2);
assert.deepEqual($$(".hunk-stage").map((b) => b.textContent), ["Unstage hunk", "Stage hunk"]);
assert.equal($$(".hunk.staged").length, 1);
$$(".hunk-stage")[1].click();
await until(() => $(table).checked && !$(table).indeterminate);
// The diff follows a moment after the file list.
await until(() => $$(".hunk-stage").every((b) => b.textContent === "Unstage hunk"));
assert.equal($$(".hunk-stage").length, 2);
const settled = () => until(() => !$('.all input[aria-disabled], .commit .primary:disabled'));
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

// Split panes follow the focus.
button("Open Mobile app beside").click();
await until(() => panes().length === 2);
assert.deepEqual([panes(), active()], [["Admin panel", "Mobile app"], "Mobile app"]);
assert.equal($(".commit input").value, "Mobile draft");
$$(".pane")[0].dispatchEvent(new w.MouseEvent("pointerdown", { bubbles: true }));
await until(() => active() === "Admin panel");
assert.match($(".branches small").textContent, /Admin panel/);
row("Landing page")
  .querySelector("button")
  .dispatchEvent(new w.MouseEvent("click", { bubbles: true, shiftKey: true }));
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
button("Open Landing page beside").click();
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
await until(() => $$(".repo .branch").every((b) => b.textContent === "feature/new-idea"));
await until(() => $(".sync b").textContent === "Publish branch" && !$(".popup"));
$(".sync button").click();
await until(() => /Push Admin panel/.test($(".sync b").textContent));

// Find a repository inside a project, and one outside of any project.
press("p", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "dotf");
await until(() => $$(".popup .options .option").length === 1);
press("Enter", {}, $(".popup input"));
await until(() => $(".project b").textContent === "Dotfiles");
assert.equal($(".repos"), null);
assert.deepEqual(panes(), ["Dotfiles"]);
press("p", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "landing");
await until(() => byText(".options .option", "Halal Scanner · feature/new-idea"));
byText(".options .option", "Halal Scanner · feature/new-idea").click();
await until(() => active() === "Landing page");
// The split is still there after the detour.
assert.equal(panes().length, 3);

// Editing a project changes the list. Removing it keeps the repositories.
press("p", { metaKey: true });
await until(() => $(".popup .option"));
byText(".option", "Edit Halal Scanner").click();
await until(() => $(".pick"));
$$(".pick input")[0].click();
await until(() => !$$(".pick input")[0].checked);
$(".dialog .primary").click();
await until(() => $$(".repo").length === 2 && !$(".dialog"));
press("p", { metaKey: true });
await until(() => $(".popup .option"));
byText(".option", "Edit Halal Scanner").click();
await until(() => byText(".dialog button", "Remove project"));
byText(".dialog button", "Remove project").click();
await until(() => $(".dialog .danger"));
$(".dialog .danger").click();
await until(() => !$(".repos") && !$(".dialog"));
press("p", { metaKey: true });
await until(() => $(".popup .option"));
type($(".popup input"), "dotf");
await until(() => $$(".popup .options .option").length === 1);
press("Enter", {}, $(".popup input"));
// Reopen before the menu has finished closing. It starts over instead of showing the old search.
for (let i = 0; i < 500 && $(".project b").textContent !== "Dotfiles"; i++) await Promise.resolve();
assert.ok($(".popup") && $(".project b").textContent === "Dotfiles", "The menu is still closing");
press("p", { metaKey: true });
await until(() => $$(".popup .options .option").length === 4);
// Holding Command shows the numbers.
press("Escape", {}, $(".popup input"));
press("Meta", { metaKey: true });
await until(() => $(".app.keys"));
d.dispatchEvent(new w.KeyboardEvent("keyup", { key: "Meta", bubbles: true }));
await until(() => !$(".app.keys"));
w.close();

// One message commits the selected files of the whole project, and one click pushes them all.
{
  const { window } = boot();
  const { $, $$, until, type, press, byText } = driver(window);
  const row = (name) => $$(".repo").find((r) => r.querySelector("b").textContent === name);
  const meta = (name) => row(name).querySelector(".meta").textContent;
  await until(() => $$(".repo").length === 3 && $(".commit input"));
  row("Mobile app").querySelector("button").click();
  await until(() => $('.file[title="pubspec.yaml"]'));
  $('input[aria-label="Include pubspec.yaml"]').click();
  await until(() => byText(".commit button", "Commit 2 files in 2 repositories"));
  type($(".commit input"), "Add scan history");
  await until(() => !byText(".commit button", "in 2 repositories").disabled);
  byText(".commit button", "in 2 repositories").click();
  await until(() => /Committed in 2 repositories/.test($(".notice")?.textContent));
  assert.deepEqual([meta("Admin panel"), meta("Mobile app"), $(".commit input").value], ["↑22", "↑13", ""]);
  $(".last button").click();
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
  // Discarding and taking back a commit need no question, because both can be undone.
  const menuOf = async (el, item) => {
    el.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await until(() => byText('[role="menuitem"]', item));
    byText('[role="menuitem"]', item).click();
  };
  await until(() => !$('.all input[aria-disabled]'));
  await menuOf($('.file[title="lib/router.dart"]'), "Discard changes");
  await until(() => /Discarded changes to router.dart/.test($(".notice")?.textContent) && !$('.file[title="lib/router.dart"]'));
  assert.equal($('[role="dialog"]'), null);
  byText(".notice button", "Undo").click();
  await until(() => $('.file[title="lib/router.dart"]') && !$(".notice"));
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
  await until(() => row("Admin panel").querySelector(".branch").textContent === "develop");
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
  type($('input[aria-label="Find commits"]'), "TORCH");
  await until(() => String(entries()) === "Add torch button to scanner");
  type($('input[aria-label="Find commits"]'), "nothing like it");
  await until(() => /No commits found/.test($(".side .empty")?.textContent));
  // The pane says what to do next.
  assert.match($(".pane.active .empty").textContent, /Nothing in the history matches “nothing like it”/);
  byText(".pane.active .empty button", "Clear search").click();
  await until(() => entries().length === 3 && $('input[aria-label="Find commits"]').value === "");
  const file = $('[aria-label="Files in this commit"] .file');
  file.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await until(() => byText('[role="menuitem"]', "Show its history"));
  byText('[role="menuitem"]', "Show its history").click();
  await until(() => /History of pubspec.yaml/.test($(".side .all")?.textContent) && entries().length === 1);
  $('[aria-label="Show all commits"]').click();
  await until(() => entries().length === 3);
  $$(".tabs button")[0].click();
  // Work that waits in another repository is offered once this one has nothing to sync.
  $(".sync button").click();
  await until(() => $(".sync b").textContent === "Pull Landing page");
  $(".sync button").click();
  await until(() => $(".sync b").textContent === "Fetch all 3 repositories");
  window.close();
}

// Without a project there is nothing to take a repository out of, and its menu has no line in that place.
{
  const { window } = boot();
  const { $, $$, until, press, byText } = driver(window);
  await until(() => $$(".repo").length === 3);
  press("p", { metaKey: true });
  await until(() => byText(".options .option", "Dotfiles"));
  byText(".options .option", "Dotfiles").click();
  await until(() => $(".project b").textContent === "Dotfiles" && !$(".popup"));
  press("p", { metaKey: true });
  await until(() => byText(".options .option", "Dotfiles"));
  byText(".options .option", "Dotfiles").dispatchEvent(
    new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
  );
  const remove = () => byText('[role="menuitem"]', "Remove repository");
  await until(remove);
  assert.match(remove().previousElementSibling.textContent, /Repository settings/);
  window.close();
}
console.log("Workspace interactions passed");
