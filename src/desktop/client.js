import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { RepositoryCache } from "./cache";

let lastKey = 0;
const watching = new Map();
let heard;

// Every Git request goes through one command. Only repository IDs cross over. Rust owns the paths.
function git(cmd, args = {}, onProgress) {
  if (!onProgress) return invoke("call", { call: { cmd, args } });
  heard ??= listen("progress", ({ payload: [key, text] }) => watching.get(key)?.(text));
  const key = ++lastKey;
  watching.set(key, onProgress);
  const done = invoke("call", { key, call: { cmd, args } }).finally(() =>
    watching.delete(key),
  );
  done.cancel = () => git("cancel", { key });
  return done;
}

export const client = {
  cache: new RepositoryCache(),
  git,
  async load() {
    const { repos, ...rest } = await git("load");
    // A path's position is its ID, so number them before skipping empty slots.
    return { ...rest, repos: repos.flatMap((repo, id) => (repo ? { id, ...repo } : [])) };
  },
  pickFolder: (title) => invoke("pick_folder", { title }),
  // Pictures arrive as plain bytes and never become text.
  content: (id, at, file) => invoke("content", { id, at, file }),
  watch(id, refresh, onError) {
    const events = new Channel(refresh);
    const started = invoke("watch", { id, events });
    started.catch(onError);
    return () => {
      events.onmessage = () => {};
      started.then(() => invoke("unwatch", { key: events.id })).catch(() => {});
    };
  },
  setMenu: (menus) => invoke("set_menu", { menus }),
  on(name, handler) {
    const ready = listen(name, ({ payload }) => handler(payload));
    return () => ready.then((stop) => stop());
  },
  async onDropFolders(handler, hover) {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    return getCurrentWebview().onDragDropEvent(({ payload }) => {
      hover(payload.type === "enter" || payload.type === "over");
      if (payload.type === "drop") handler(payload.paths);
    });
  },
  async zoom(factor) {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().setZoom(factor);
  },
};
