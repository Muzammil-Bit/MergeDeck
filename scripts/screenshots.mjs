// Takes the screenshots of the README. Run `npm run screenshots` after a change to the design.
// The built app runs in Chrome against a pretend backend, so no real repository is involved.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { project, repos } from "./trailmark.mjs";

const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const folder = "docs/screenshots/";
const app = { width: 1240, height: 800 };
const picture = { width: 1400, height: 930 };
const only = process.argv.slice(2);

const summary = "Save trail maps for offline use";
const body = "Downloads resume after the signal is lost, and every bundle is checked before use.";
const pair = { axis: 1, ratio: 52, first: { key: 0, id: 1 }, second: { key: 1, id: 2 } };
// `steps` run in the page, one after another. `ready` is what the picture has to show.
const shots = [
  {
    name: "changes",
    theme: "dark",
    together: true,
    steps: ({ write }) => {
      write(".summary input", "SUMMARY");
      write(".box textarea", "BODY");
    },
    ready: () => document.querySelector(".commit .primary:enabled") && document.querySelector(".pane .staged"),
  },
  {
    name: "side-by-side",
    theme: "light",
    layout: { root: pair, focus: 0 },
    steps: ({ file, write }) => {
      file("handler.go");
      write(".summary input", "SUMMARY");
      write(".box textarea", "BODY");
    },
    other: { 2: "src/trails/DownloadButton.tsx" },
    ready: () => /bundle streams/.test(document.body.textContent) && /Save for offline/.test(document.body.textContent),
  },
  {
    name: "branches",
    theme: "dark",
    together: true,
    steps: ({ press }) => press("b"),
    ready: () => /Switches 3/.test(document.querySelector(".popup")?.textContent),
  },
  {
    name: "history",
    theme: "dark",
    together: true,
    steps: ({ history }) => history("Show elevation"),
    ready: () => /One change in 3/.test(document.querySelector(".about")?.textContent) && /RuleMark/.test(document.body.textContent),
  },
  {
    name: "next-step",
    theme: "light",
    layout: { root: { key: 0, id: 3 }, focus: 0 },
    steps: () => {},
    ready: () => /2 commits to pull/.test(document.querySelector(".now")?.textContent),
  },
];

// Everything below runs in the page, before the app starts.
function backend({ project, repos, theme, session, other = {} }) {
  let last = 0;
  const total = (file) => file.raw.split("\n").filter((line) => /^[+-](?!\+\+ |-- )/.test(line)).length;
  const known = (id, hash) => repos[id].commits.find((commit) => commit.hash === hash);
  const calls = {
    load: () => ({
      repos: repos.map(({ name }) => ({ path: "/Users/maya/Code/" + name, missing: false })),
      projects: [{ id: 0, name: project, repos: repos.map((_, id) => id) }],
      settings: { theme, fetchEvery: 0, editor: "Zed" },
    }),
    tools: () => ({ editors: ["Zed"], terminals: ["Terminal"] }),
    identity: () => ({ name: "Maya Lindqvist", email: "", defaultBranch: "main" }),
    status: ({ id }) => {
      const { name, branch, files, commits, ahead, behind, stashes, fetched } = repos[id];
      const [{ hash, title, time }] = commits;
      const first = files.toSorted((a, b) => (b.name === other[id]) - (a.name === other[id]));
      return {
        head: hash,
        branch,
        detached: false,
        unborn: false,
        operation: null,
        upstream: "origin/" + branch,
        remotes: [{ name: "origin", url: `https://github.com/trailmark/${name.toLowerCase().replace(" ", "-")}.git` }],
        last: ahead ? { hash, title, time, merge: false } : null,
        files: first.map(({ name, code, staged }) => ({ name, code, staged: !!staged, unstaged: staged !== true })),
        ...{ ahead, behind, stashes, fetched },
      };
    },
    diff: ({ id, file }) => {
      const found = repos[id].files.find((f) => f.name === file.name);
      const staged = Array.isArray(found.staged) ? found.staged : file.staged ? [[0, total(found)]] : [];
      return { raw: found.raw, tag: found.name, staged };
    },
    history: ({ id, tip }) => ({
      commits: (tip === "HEAD" ? repos[id].commits : repos[id].incoming).map(({ message, files, ...commit }) => commit),
      local: repos[id].commits.slice(0, repos[id].ahead).map((commit) => commit.hash),
      more: false,
    }),
    details: ({ id, to }) => {
      const { message, author, time, files } = known(id, to);
      const lines = (raw, sign) => raw.split("\n").filter((line) => line[0] === sign && !line.startsWith(sign.repeat(3))).length;
      return {
        message,
        committer: author,
        email: "",
        time,
        files: files.map(({ name, code, raw }) => ({ name, code, adds: lines(raw, "+"), dels: lines(raw, "-"), base: "", to })),
      };
    },
    between: ({ id, to, file }) => ({ raw: known(id, to).files.find((f) => f.name === file.name).raw, tag: to, staged: [] }),
    branches: ({ id }) => ({
      main: "main",
      list: repos[id].branches.map((name, i) => ({ name, upstream: "origin/" + name, time: Date.now() / 1000 - i * 90000 })),
    }),
  };
  localStorage.setItem("relay.session.v2", JSON.stringify(session));
  window.isTauri = true;
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: () => ++last,
    invoke: async (command, params) => (command === "call" ? structuredClone(calls[params.call.cmd]?.(params.call.args) ?? null) : 1),
  };
  window.tools = {
    write(selector, text) {
      const field = document.querySelector(selector);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
    press: (key) => document.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true })),
    file: (name) => document.querySelector(`.side .file[title$="${name}"]`).click(),
    async history(title) {
      document.querySelectorAll(".tabs button")[1].click();
      const find = () => [...document.querySelectorAll(".side .entry")].find((entry) => entry.textContent.includes(title));
      while (!find()) await new Promise((done) => setTimeout(done, 20));
      find().click();
    },
  };
}

const glows = {
  dark: "radial-gradient(at 12% 4%, #3f6fe0 0, #0000 48%), radial-gradient(at 90% 0, #7d55d6 0, #0000 46%), radial-gradient(at 100% 100%, #e08a55 0, #0000 40%), #29306b",
  light: "radial-gradient(at 8% 6%, #bcd5ff 0, #0000 50%), radial-gradient(at 94% 4%, #d9c8ff 0, #0000 46%), radial-gradient(at 100% 100%, #ffd2b5 0, #0000 42%), #e3e9f7",
};
const frame = (image, theme) => `<!doctype html><style>
body { margin: 0; height: 100vh; background: ${glows[theme]}; }
div { position: absolute; left: 80px; top: 60px; width: ${app.width}px; height: ${app.height}px; overflow: hidden; border-radius: 12px;
  box-shadow: 0 0 0 1px ${theme === "dark" ? "#ffffff2e" : "#00000024"}, 0 28px 70px ${theme === "dark" ? "#0009" : "#26346640"}, 0 6px 18px #0003; }
img { width: 100%; display: block; }
i { position: absolute; top: 16px; width: 13px; height: 13px; border-radius: 50%; }
</style><div><img src="data:image/png;base64,${image}">
<i style="left:16px;background:#ff5f57"></i><i style="left:39px;background:#febc2e"></i><i style="left:62px;background:#28c840"></i></div>`;

const profile = await mkdtemp(join(tmpdir(), "mergedeck-screenshots-"));
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--hide-scrollbars", "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
const closed = new Promise((done) => browser.once("exit", done).once("error", done));
const until = async (what, look) => {
  for (const end = Date.now() + 15000; Date.now() < end; await new Promise((done) => setTimeout(done, 50))) {
    const found = await look();
    if (found) return found;
  }
  throw Error("Timed out: " + what);
};
try {
  const port = await until("Chrome", () => readFile(join(profile, "DevToolsActivePort"), "utf8").then((text) => text.split("\n")[0], () => null));
  const [{ webSocketDebuggerUrl }] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((page) => page.type === "page");
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((done) => (socket.onopen = done));
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const [done, fail] = waiting.get(id) ?? [];
    if (error) fail?.(Error(error.message));
    else done?.(result);
  };
  let last = 0;
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      waiting.set(++last, [done, fail]);
      socket.send(JSON.stringify({ id: last, method, params }));
    });
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const size = (box) => send("Emulation.setDeviceMetricsOverride", { ...box, deviceScaleFactor: 2, mobile: false });
  await send("Page.enable");
  for (const { name, theme, together = false, width = 300, layout, steps, ready, other } of shots.filter((shot) => !only.length || only.includes(shot.name))) {
    const session = { view: { project: 0, repo: null }, layouts: layout ? { p0: layout } : {}, together: { p0: together }, width };
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${backend})(${JSON.stringify({ project, repos, theme, session, other })})` });
    await size(app);
    await send("Page.navigate", { url: `${pathToFileURL("dist/index.html")}?${name}` });
    await until(name + " to load", () => run(`document.querySelectorAll("[data-repo]").length === ${repos.length} && !!document.querySelector(".pane .code, .pane .now")`));
    await run(`(${String(steps).replace("SUMMARY", summary).replace("BODY", body)})(tools)`);
    await until(name, () => run(`!!(${ready})()`));
    // Nothing is focused, and everything that moves has arrived.
    await run(`${name !== "branches"} && document.activeElement.blur(); Promise.all(document.getAnimations().filter((a) => a.timeline === document.timeline).map((a) => a.finished.catch(() => {}))).then(() => new Promise((done) => setTimeout(done, 300)))`);
    const { data } = await send("Page.captureScreenshot");
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    await size(picture);
    await send("Page.navigate", { url: "about:blank" });
    await run(`document.open(), document.write(${JSON.stringify(frame(data, theme))}), document.close(), document.querySelector("img").decode()`);
    const shot = await send("Page.captureScreenshot", { format: "webp", quality: 90 });
    await writeFile(`${folder}${name}.webp`, Buffer.from(shot.data, "base64"));
    console.log(`${folder}${name}.webp`);
  }
} finally {
  browser.kill();
  await closed;
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
