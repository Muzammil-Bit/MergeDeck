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
await click($(".lookup"));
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
await click($('[aria-label="Stacked"]'));
assert.ok($(".l2"));
await click($('[aria-label="Side by side"]'));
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
await click($('[aria-label="Side by side"]'));
assert.deepEqual(panes(), ["Mobile", "Backend"]);
await click($('[aria-label="Single pane"]'));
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
console.log("Editor interactions passed");
w.close();
