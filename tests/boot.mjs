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
export function boot(saved, invoke) {
  return new JSDOM(page, {
    url: "https://relay.local/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(w) {
      if (invoke) {
        w.isTauri = true;
        w.__TAURI_INTERNALS__ = { invoke, transformCallback: () => 1 };
      }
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
