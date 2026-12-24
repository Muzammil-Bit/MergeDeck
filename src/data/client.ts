import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Api, Report, SavedSettings, Work } from "./api";
import type { Client, Loaded } from "../types";
import { RepositoryCache } from "./cache";

let lastKey = 0;
const watching = new Map<number, Report>();
let heard: Promise<() => void> | undefined;

// Every Git request goes through one command. Only repository IDs cross over. Rust owns the paths.
function git<K extends keyof Api>(cmd: K, args: Parameters<Api[K]>[0] = {}, onProgress?: Report): Work<ReturnType<Api[K]>> {
  if (!onProgress) return invoke("call", { call: { cmd, args } });
  heard ??= listen<[key: number, text: string]>("progress", ({ payload: [key, text] }) => watching.get(key)?.(text));
  const key = ++lastKey;
  watching.set(key, onProgress);
  const done: Work<ReturnType<Api[K]>> = invoke<ReturnType<Api[K]>>("call", { key, call: { cmd, args } }).finally(() =>
    watching.delete(key),
  );
  done.cancel = () => void git("cancel", { key });
  return done;
}

interface DesktopClient extends Client {
  load(): Promise<Loaded & { settings: SavedSettings | null }>;
}

export const client: DesktopClient = {
  cache: new RepositoryCache(),
  git,
  async load() {
    const { repos, ...rest } = await git("load");
    // A path's position is its ID, so number them before skipping empty slots.
    return { ...rest, repos: repos.flatMap((repo, id) => (repo ? { id, ...repo } : [])) };
  },
  pickFolder: (title) => invoke("pick_folder", { title }),
  pickFolders: (title) => invoke("pick_folders", { title }),
  // Pictures arrive as plain bytes and never become text.
  content: (id, at, file) => invoke("content", { id, at, file }),
  watch(id, refresh, onError) {
    const events = new Channel<void>(refresh);
    const started = invoke("watch", { id, events });
    started.catch(onError);
    return () => {
      events.onmessage = () => {};
      started.then(() => invoke("unwatch", { key: events.id })).catch(() => {});
    };
  },
  findUpdate: () => invoke("find_update"),
  forgetUpdate: () => invoke("forget_update"),
  installUpdate: () => invoke("install_update"),
  setMenu: (menus) => invoke("set_menu", { menus }),
  on(name, handler) {
    const ready = listen<Parameters<typeof handler>[0]>(name, ({ payload }) => handler(payload));
    return () => void ready.then((stop) => stop());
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
