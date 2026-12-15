import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
// jsdom runs classic scripts. Execute the self-contained production bundle after the root exists.
const html = readFileSync("dist/index.html", "utf8");
const script = html.match(/<script[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/);
assert.ok(script, "Expected an inline application bundle");
const page = html.replace(script[0], "").replace("</body>", () => `<script>${script[1]}</script></body>`);
const dom = new JSDOM(page, {
  url: "https://relay.local/",
  runScripts: "dangerously",
  pretendToBeVisual: true,
  beforeParse(w) {
    w.innerWidth = 728;
    w.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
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
const input = $(".commit input");
Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, "value").set.call(
  input,
  "Draft",
);
input.dispatchEvent(new w.Event("input", { bubbles: true }));
await wait();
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
await click($(".lookup"));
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
    const i = [...this.parentElement.children].indexOf(this),
      l = this.parentElement.className;
    r = l.includes("l1")
      ? { left: 1000 + i * 200, top: 1000, width: 200, height: 400 }
      : l.includes("l2")
        ? { left: 1000, top: 1000 + i * 200, width: 400, height: 200 }
        : { left: 1000, top: 1000, width: 400, height: 400 };
  }
  return {
    ...r,
    x: r.left,
    y: r.top,
    right: r.left + r.width,
    bottom: r.top + r.height,
  };
};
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
  const zone = $(".dropzone")?.className;
  assert.ok($(".dragchip"), "Expected a drag preview");
  mouse("mouseup", d, x, y);
  await wait();
  assert.equal($(".dragchip"), null);
  return zone;
}
await click($('.slot.active [aria-label="Focus repository"]'));
assert.deepEqual(panes(), ["Backend"]);
assert.equal(await dragTo(row(2), 1380, 1200), "dropzone right");
assert.deepEqual(panes(), ["Backend", "Dashboard"]);
assert.ok($(".l1"));
assert.equal(await dragTo(row(3), 1100, 1020), "dropzone top");
assert.deepEqual(panes(), ["Shared", "Backend"]);
assert.ok($(".l2"));
assert.equal(await dragTo(row(0), 1200, 1300), "dropzone center");
assert.deepEqual(panes(), ["Shared", "Mobile"]);
assert.equal(await dragTo(row(0), 1380, 1300), undefined);
assert.deepEqual(panes(), ["Shared", "Mobile"]);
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
await click(row(7));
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
assert.ok($(".l2"), "The workspace kept the stacked layout");
row(0).focus();
await key("KeyM", row(0));
assert.ok($(".dragchip"));
await key("ArrowRight");
assert.equal($(".dropzone")?.className, "dropzone left");
await key("ArrowDown");
await key("ArrowRight");
assert.equal($(".dropzone")?.className, "dropzone center");
await key("ArrowRight");
assert.equal($(".dropzone")?.className, "dropzone right");
await key("Enter");
assert.deepEqual(panes(), ["Dealer portal", "Mobile"]);
assert.ok($(".l1"));
await key("KeyM", row(3));
await key("Escape");
assert.equal($(".dragchip"), null);
assert.deepEqual(panes(), ["Dealer portal", "Mobile"]);
console.log("Editor interactions passed");
w.close();
