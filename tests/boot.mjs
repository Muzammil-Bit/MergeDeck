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
  // Lazy parts are inlined too. Their loader only asks where the page is.
  .replace("</body>", () => `<script>${script[1].replaceAll("import.meta", "({ url: location.href })")}</script></body>`);
export function boot(saved, invoke, platform) {
  return new JSDOM(page, {
    url: "https://relay.local/",
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(w) {
      if (platform) Object.defineProperty(w.navigator, "platform", { value: platform });
      if (invoke) {
        w.isTauri = true;
        const metadata = { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } };
        // Listeners and channels, so a test can announce something the way Rust does.
        w.callbacks = [];
        const transformCallback = (callback) => w.callbacks.push(callback) - 1;
        w.__TAURI_INTERNALS__ = { invoke, metadata, transformCallback };
        w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
      }
      for (const [key, value] of Object.entries(saved ?? {}))
        if (value) w.localStorage.setItem(key, value);
      w.innerWidth = 1240;
      w.structuredClone = structuredClone;
      w.Element.prototype.getAnimations = () => [];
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
          if (!el.classList.contains("viewport")) return;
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

// Short names for what the tests do most.
export function driver(w) {
  const $ = (s) => w.document.querySelector(s);
  const $$ = (s) => [...w.document.querySelectorAll(s)];
  return {
    $,
    $$,
    async until(check) {
      for (let i = 0; i < 250; i++) {
        if (check()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail("Timed out: " + check);
    },
    type(field, value) {
      const { prototype } = w[field.constructor.name];
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(
        field,
        value,
      );
      field.dispatchEvent(new w.Event("input", { bubbles: true }));
    },
    press(key, options = {}, target = w.document) {
      target.dispatchEvent(
        new w.KeyboardEvent("keydown", {
          key,
          bubbles: true,
          cancelable: true,
          ...options,
        }),
      );
    },
    byText: (selector, text) =>
      $$(selector).find((el) => el.textContent.includes(text)),
  };
}
