import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
// jsdom runs classic scripts. Execute the self-contained production bundle after the root exists.
const html = readFileSync("dist/index.html", "utf8");
const script = html.match(
  /<script[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/,
);
assert.ok(script, "Expected an inline application bundle");
const page = html
  .replace(script[0], "")
  .replace("</body>", () => `<script>${script[1]}</script></body>`);
function boot(saved) {
  return new JSDOM(page, {
    url: "https://relay.local/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(w) {
      if (saved) w.localStorage.setItem("relay.workspace-layouts.v1", saved);
      w.innerWidth = 728;
      const observers = new Set();
      let contentRect = { width: 1440, height: 900 };
      w.resizeEditor = (width, height) => {
        contentRect = { width, height };
        for (const observer of observers)
          observer.callback([{ target: observer.el, contentRect }]);
      };
      w.ResizeObserver = class {
        constructor(callback) {
          this.callback = callback;
        }
        observe(el) {
          if (!el.classList.contains("pane-viewport")) return;
          this.el = el;
          observers.add(this);
          this.callback([{ target: el, contentRect }]);
        }
        unobserve() {
          observers.delete(this);
        }
        disconnect() {
          observers.delete(this);
        }
      };
      w.Element.prototype.scrollIntoView = () => {};
      w.matchMedia = () => ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      });
    },
  });
}
const dom = boot();
const w = dom.window,
  d = w.document,
  $ = (s) => d.querySelector(s),
  wait = () => new Promise((r) => setTimeout(r, 70));
async function click(e) {
  assert.ok(e);
  e.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, button: 0 }));
  e.dispatchEvent(new w.MouseEvent("mouseup", { bubbles: true, button: 0 }));
  e.click();
  await wait();
}
const panes = () =>
  Array.from(d.querySelectorAll(".slot section h2"), (e) => e.textContent);
await wait();
const positionFor = (name) => $(`[aria-label="Diff position for ${name}"]`);
function position(name, value) {
  const select = positionFor(name);
  select.value = value;
  select.dispatchEvent(new w.Event("change", { bubbles: true }));
  return wait();
}
assert.equal(positionFor("Mobile").value, "auto");
assert.equal($(".slot section").dataset.diff, "below");
await position("Mobile", "right");
assert.equal($(".slot section").dataset.diff, "right");
assert.equal(positionFor("Backend").value, "auto");
w.resizeEditor(1440, 500);
await wait();
assert.equal(positionFor("Backend").closest("section").dataset.diff, "right");
await position("Backend", "below");
assert.equal(positionFor("Backend").closest("section").dataset.diff, "below");
w.resizeEditor(1440, 900);
await wait();
const input = $(".commit input");
assert.equal($(".commit button").dataset.ready, "false");
Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(
  input,
  "Draft",
);
input.dispatchEvent(new w.Event("input", { bubbles: true }));
await wait();
assert.equal($(".commit button").dataset.ready, "true");
assert.equal($(".picker"), null);
await click(d.querySelectorAll(".groupName")[2]);
const avatars = [...d.querySelectorAll("aside .repo-avatar")];
assert.equal(avatars.length, 10);
const tabs = d.querySelectorAll("[data-tab]");
assert.equal(tabs.length, 4);
for (const tab of tabs) {
  const sidebar = $(`[data-repo="${tab.dataset.tab}"] .repo-avatar`);
  assert.ok(sidebar.isEqualNode(tab.querySelector(".repo-avatar")));
}
assert.equal(new Set(avatars.map((a) => a.textContent)).size, 10);
await click(d.querySelectorAll(".groupName")[2]);
const filter = (label) =>
  click(
    [...d.querySelectorAll(".filters button")].find((b) =>
      b.textContent.startsWith(label),
    ),
  );
const row = (id) => $('[data-repo="' + id + '"]');
assert.equal(row(0).querySelector(".repo-name").textContent, "Mobile");
assert.equal(
  row(0).querySelector(".repo-branch").textContent,
  "feat/scan-result",
);
assert.ok(row(0).querySelector(".dirty"));
assert.equal(row(3).querySelector(".dirty"), null);
assert.match(row(0).title, /feat\/scan-result/);
assert.ok(avatars[0].isEqualNode($(".current-repo .repo-avatar")));
await click($('.slot.active [aria-label="Open repository"]'));
const results = d.querySelectorAll(".finder > button");
assert.equal(results.length, avatars.length);
results.forEach((result, i) => {
  assert.ok(avatars[i].isEqualNode(result.querySelector(".repo-avatar")));
});
await filter("Open");
assert.equal(
  d.querySelectorAll(".finder button:not(.filters button)").length,
  4,
);
await filter("Changed");
assert.equal(
  d.querySelectorAll(".finder button:not(.filters button)").length,
  7,
);
await click($(".finder button:not(.filters button)"));
await click($(".groupName"));
assert.equal(row(0), null);
await click($(".groupName"));
await click(row(2));
assert.deepEqual(panes(), ["Dashboard", "Backend"]);
await click(row(0));
await click($('[aria-label="Focus repository"]'));
assert.deepEqual(panes(), ["Mobile"]);
await click($('[aria-label="Restore split"]'));
assert.ok($(".l1"));
const branch = $(".branch select");
branch.value = "main";
branch.dispatchEvent(new w.Event("change", { bubbles: true }));
await wait();
assert.equal(row(0).querySelector(".repo-branch").textContent, "main");
await click($('[aria-label="Hide sidebar"]'));
assert.equal($("aside"), null);
await click($('[aria-label="Show sidebar"]'));
assert.ok(row(0));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
await click($('[data-tab="3"]'));
assert.deepEqual(panes(), ["Mobile", "Shared"]);
await click($('[data-tab="1"]'));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
await click($('[data-tab="0"]'));
const view = (n) =>
  click(
    [...d.querySelectorAll(".slot .modes [role=tab]")].find(
      (el) => el.textContent === n,
    ),
  );
await view("History");
assert.match($(".list").textContent, /defaults/);
await view("Changes");
assert.equal($(".commit input").value, "Draft");
await click($(".tick input") || $(".tick"));
assert.match($(".commit button").textContent, /2 files/);
await click($(".tick input") || $(".tick"));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
await click($('.slot.active [aria-label="Focus repository"]'));
assert.deepEqual(panes(), ["Mobile"]);
await click($(".commit button"));
assert.equal($(".commit input").value, "");
assert.equal($(".commit button").dataset.ready, "false");
assert.match(row(0).title, /1 changed file/);
await click($('[aria-label="Open Backend beside"]'));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
assert.ok(row(0).querySelector(".dirty"));
const backend = d.querySelectorAll(".commit input")[1];
Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(
  backend,
  "Finish backend",
);
backend.dispatchEvent(new w.Event("input", { bubbles: true }));
await wait();
await click(d.querySelectorAll(".commit button")[1]);
assert.equal(row(1).querySelector(".dirty"), null);
// Drag and drop (dnd-kit): pane edges split, the middle replaces, a workspace header opens its repos.
// jsdom has no layout, so give the panes a fixed geometry starting at (1000, 1000).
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
  } else if (
    this.classList.contains("strip") ||
    this.classList.contains("tab")
  ) {
    const slot = this.closest(".slot").getBoundingClientRect();
    const tab = this.classList.contains("tab");
    const i = tab ? [...this.parentElement.children].indexOf(this) : 0;
    r = {
      left: slot.left + i * 40,
      top: slot.top,
      width: tab ? 40 : slot.width,
      height: 12,
    };
  }
  return {
    ...r,
    x: r.left,
    y: r.top,
    right: r.left + r.width,
    bottom: r.top + r.height,
  };
};
Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", {
  configurable: true,
  get() {
    return this.getBoundingClientRect().height;
  },
});
function mouse(type, el, x, y) {
  el.dispatchEvent(
    new w.MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: x,
      clientY: y,
    }),
  );
}
const slots = () => [...d.querySelectorAll(".slot")];
async function dragTo(source, x, y) {
  mouse("mousedown", source, 500, 500);
  await wait();
  mouse("mousemove", d, 520, 520);
  await wait();
  mouse("mousemove", d, x, y);
  await wait();
  const zone =
    $(".dropzone")?.className ?? $(".insert-before, .insert-after")?.className;
  const preview = [...d.querySelectorAll(".dropzone, .drop-remainder")].map(
    (el) => el.style.cssText,
  );
  assert.ok($(".dragchip"), "Expected a drag preview");
  mouse("mouseup", d, x, y);
  await wait();
  assert.equal($(".dragchip"), null);
  for (const rect of preview)
    assert.ok(
      slots().some((el) => el.style.cssText === rect),
      "Drop matches preview bounds",
    );
  return zone;
}
const tab = (id) => $(`[data-tab="${id}"]`);
const order = (i) =>
  [...slots()[i].querySelectorAll("[data-tab]")].map((el) =>
    Number(el.dataset.tab),
  );
const undo = () => click($('[role="status"] button'));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
w.resizeEditor(900, 700);
await wait();
assert.equal(await dragTo(tab(0), 1180, 1200), undefined);
assert.match($('[role="status"]').textContent, /360 × 360/);
assert.equal(await dragTo(tab(0), 1100, 1380), undefined);
assert.deepEqual(panes(), ["Mobile", "Backend"]);
w.resizeEditor(1440, 900);
await wait();
assert.equal(await dragTo(tab(0), 1180, 1200), "dropzone right");
assert.deepEqual(panes(), ["Dashboard", "Mobile", "Backend"]);
assert.equal(slots()[2].style.width, "50%");
assert.equal(slots()[0].style.width, "25%");
assert.equal(await dragTo(tab(0), 1300, 1200), "dropzone center");
assert.deepEqual(panes(), ["Dashboard", "Mobile"]);
assert.deepEqual(order(1), [1, 3, 0]);
await undo();
assert.deepEqual(panes(), ["Dashboard", "Mobile", "Backend"]);
await click($('[aria-label="Close Mobile"]'));
assert.deepEqual(panes(), ["Dashboard", "Backend"]);
await click(row(0));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
assert.match(await dragTo(tab(0), 1005, 1005), /insert-before/);
await click(tab(1));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
assert.match(await dragTo(tab(0), 1075, 1005), /insert-after/);
assert.deepEqual(order(0), [2, 0]);
await undo();
assert.match(await dragTo(tab(2), 1205, 1005), /insert-before/);
assert.deepEqual(order(1), [2, 1, 3]);
assert.deepEqual(panes(), ["Mobile", "Dashboard"]);
await undo();
await click($('.slot.active [aria-label="Open repository"]'));
const result = [...d.querySelectorAll(".finder > button")].find((el) =>
  el.textContent.includes("Infrastructure"),
);
assert.equal(await dragTo(result, 1300, 1200), "dropzone center");
assert.deepEqual(panes(), ["Mobile", "Infrastructure"]);
await undo();
assert.equal(await dragTo(tab(0), 850, 900), undefined);
assert.deepEqual(panes(), ["Mobile", "Backend"]);
await click($('.slot.active [aria-label="Focus repository"]'));
assert.deepEqual(panes(), ["Backend"]);
assert.equal(await dragTo(tab(1), 1200, 1200), undefined);
assert.deepEqual(panes(), ["Backend"]);
assert.equal(await dragTo(tab(1), 1020, 1200), "dropzone left");
assert.deepEqual(panes(), ["Backend", "Shared"]);
assert.ok($(".l1"));
await undo();
assert.equal(await dragTo(tab(2), 1200, 1380), "dropzone bottom");
assert.deepEqual(panes(), ["Backend", "Dashboard"]);
assert.ok($(".l2"));
await undo();
assert.equal(await dragTo(row(2), 1380, 1200), "dropzone right");
assert.deepEqual(panes(), ["Backend", "Dashboard"]);
assert.ok($(".l1"));
assert.equal(await dragTo(row(3), 1100, 1020), "dropzone top");
assert.deepEqual(panes(), ["Shared", "Backend", "Dashboard"]);
assert.equal(slots()[2].style.height, "100%");
assert.equal(await dragTo(row(0), 1100, 1300), "dropzone center");
assert.deepEqual(panes(), ["Shared", "Mobile", "Dashboard"]);
assert.equal(await dragTo(row(0), 1180, 1300), undefined);
assert.deepEqual(panes(), ["Shared", "Mobile", "Dashboard"]);
await click($('.slot.active [aria-label="Focus repository"]'));
assert.equal(await dragTo(tab(2), 1200, 1380), "dropzone bottom");
mouse("mousedown", d.querySelectorAll(".groupName")[1], 500, 500);
await wait();
mouse("mousemove", d, 520, 520);
mouse("mousemove", d, 1200, 1100);
await wait();
assert.ok($(".dropzone.group"));
assert.match($(".dragchip").textContent, /EasyMT/);
mouse("mouseup", d, 1200, 1100);
await wait();
assert.deepEqual(panes(), ["Marketplace", "Dealer portal"]);
assert.ok($('[data-tab="7"]'));
// A plain click on a row still opens it rather than starting a drag.
const easyPanes = $(".panes");
const activeGroup = () => $('.groupName[aria-current="true"]').textContent;
assert.equal(activeGroup(), "EasyMT");
await click(row(7));
assert.equal($(".panes"), easyPanes);
assert.deepEqual(panes(), ["Docs", "Dealer portal"]);
await click(row(5));
// Keyboard: M picks up, arrows jump between pane spots, Enter drops.
async function key(code, el = d.body) {
  el.dispatchEvent(
    new w.KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      code,
      key: code,
    }),
  );
  await wait();
}
assert.deepEqual(panes(), ["Marketplace", "Dealer portal"]);
assert.ok($(".l1"), "EasyMT has its own layout");
assert.equal(tab(0), null);
row(7).focus();
await key("KeyM", row(7));
assert.ok($(".dragchip"));
await key("ArrowRight");
assert.equal($(".dropzone")?.className, "dropzone top");
await key("ArrowDown");
assert.equal($(".dropzone")?.className, "dropzone center");
await key("ArrowRight");
assert.equal($(".dropzone")?.className, "dropzone right");
await key("Enter");
assert.deepEqual(panes(), ["Marketplace", "Docs", "Dealer portal"]);
assert.equal(slots()[2].style.width, "50%");
await key("KeyM", row(3));
await key("Escape");
assert.equal($(".dragchip"), null);
assert.deepEqual(panes(), ["Marketplace", "Docs", "Dealer portal"]);

// Returning to a workspace restores its arrangement and focuses the chosen tab.
await click(row(2));
assert.equal(activeGroup(), "HalalScanner");
assert.notEqual($(".panes"), easyPanes);
assert.deepEqual(panes(), ["Mobile", "Dashboard"]);
assert.ok($(".l2"));
assert.equal(tab(5), null);
assert.ok(tab(2).closest(".slot.active"));
await click(row(6));
assert.deepEqual(panes(), ["Marketplace", "Docs", "Dealer portal"]);
assert.ok(tab(6).closest(".slot.active"));
assert.equal(slots()[0].style.width, "25%");
const divider = $(".resize");
divider.hasPointerCapture = () => true;
$(".panes").getBoundingClientRect = () => ({
  left: 1000,
  top: 1000,
  width: 400,
  height: 400,
});
mouse("pointermove", divider, 1005, 1200);
await wait();
assert.equal(slots()[0].style.width, "25%");
assert.equal(slots()[1].style.width, "25%");
mouse("pointermove", divider, 1390, 1200);
await wait();
assert.equal(slots()[2].style.width, "25%");
mouse("pointermove", divider, 1240, 1200);
await wait();
assert.equal(slots()[2].style.width, "40%");
w.resizeEditor(800, 600);
await wait();
assert.equal($(".panes").style.minWidth, "1080px");
for (const slot of slots())
  assert.ok(Math.abs(parseFloat(slot.style.width) * 10.8 - 360) < 0.01);
w.resizeEditor(1440, 900);
await wait();
assert.equal(slots()[2].style.width, "40%");
await click($('.slot.active [aria-label="Focus repository"]'));
await click(row(0));
assert.deepEqual(panes(), ["Mobile", "Dashboard"]);
await click($('.slot.active [aria-label="Open repository"]'));
await click(
  [...d.querySelectorAll(".finder > button")].find((el) =>
    el.textContent.includes("Marketplace"),
  ),
);
assert.deepEqual(panes(), ["Marketplace"]);
await click($('[aria-label="Restore split"]'));
assert.deepEqual(panes(), ["Marketplace", "Docs", "Dealer portal"]);
assert.equal(await dragTo(row(2), 1100, 1100), "dropzone group");
assert.deepEqual(panes(), ["Mobile", "Dashboard"]);
await undo();
assert.deepEqual(panes(), ["Marketplace", "Docs", "Dealer portal"]);
await click(d.querySelectorAll(".groupName")[2]);
await click(row(9));
assert.deepEqual(panes(), ["Dotfiles", "Playground"]);
assert.ok(tab(9).closest(".slot.active"));
await click(row(7));
const reloaded = boot(w.localStorage.getItem("relay.workspace-layouts.v1"));
await wait();
const doc = reloaded.window.document;
assert.deepEqual(
  [...doc.querySelectorAll(".slot h2")].map((el) => el.textContent),
  ["Marketplace", "Docs", "Dealer portal"],
);
assert.ok(doc.querySelector('.slot.active [data-tab="7"]'));
assert.equal(doc.querySelectorAll(".slot")[2].style.width, "40%");
await click(doc.querySelector('[data-repo="4"]'));
assert.deepEqual(
  [...doc.querySelectorAll(".slot h2")].map((el) => el.textContent),
  ["Infrastructure", "Dashboard"],
);
assert.equal(doc.querySelector('[data-tab="7"]'), null);
await click(doc.querySelector('[data-repo="0"]'));
assert.equal(
  doc.querySelector('[aria-label="Diff position for Mobile"]').value,
  "right",
);
await click(doc.querySelector('[data-repo="1"]'));
assert.equal(
  doc.querySelector('[aria-label="Diff position for Backend"]').value,
  "below",
);
reloaded.window.close();
async function press(key, options = {}, el = d.body, type = "keydown") {
  const event = new w.KeyboardEvent(type, {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
  el.dispatchEvent(event);
  await wait();
  return event.defaultPrevented;
}
const hints = () =>
  [...d.querySelectorAll(".repo-shortcut")].map((el) => el.textContent);
assert.equal(await press("/", {}, $(".commit input")), false);
await click($('[aria-label="Hide sidebar"]'));
assert.equal(await press("/"), true);
const field = $("aside input[type=search]");
assert.equal(d.activeElement, field);
assert.equal(await press("/", {}, field), false);
function typeSearch(value) {
  Object.getOwnPropertyDescriptor(
    w.HTMLInputElement.prototype,
    "value",
  ).set.call(field, value);
  field.dispatchEvent(new w.Event("input", { bubbles: true }));
  return wait();
}
await typeSearch("easymt");
assert.equal(row(0), null);
assert.ok(row(5));
const waitForHints = () => new Promise((resolve) => setTimeout(resolve, 330));
await press("Meta", { metaKey: true }, field);
assert.deepEqual(hints(), []);
await press("c", { metaKey: true }, field);
await waitForHints();
assert.deepEqual(hints(), []);
await press("Meta", {}, field, "keyup");
await press("Meta", { metaKey: true }, field);
await waitForHints();
assert.deepEqual(hints(), ["⌘1", "⌘2", "⌘3"]);
assert.equal(await press("2", { metaKey: true }, field), true);
assert.ok(row(6).matches('[aria-current="true"]'));
await press("Meta", {}, d.body, "keyup");
assert.deepEqual(hints(), []);
await press("Meta", { metaKey: true });
await waitForHints();
assert.deepEqual(hints(), ["⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘6", "⌘7", "⌘8", "⌘9"]);
assert.equal(await press("9", { metaKey: true }), true);
assert.ok(row(8).matches('[aria-current="true"]'));
w.dispatchEvent(new w.Event("blur"));
await wait();
assert.deepEqual(hints(), []);
await click($(".groupName"));
await press("Meta", { metaKey: true });
assert.deepEqual(hints(), []);
await press("1", { metaKey: true });
assert.ok(row(5).matches('[aria-current="true"]'));
await press("Meta", {}, d.body, "keyup");
await press("/");
await typeSearch("halalscanner");
assert.ok(row(0), "Search includes collapsed groups");
await press("ArrowDown", {}, field);
await press("Enter", {}, field);
assert.ok(row(1).matches('[aria-current="true"]'));
await press("/");
await typeSearch("no-match-at-all");
assert.match($("nav").textContent, /No matching/);
await press("Escape", {}, field);
assert.equal(field.value, "");
assert.ok(row(0));
console.log("Editor interactions passed");
w.close();
