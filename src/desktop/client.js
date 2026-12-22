import { Channel, invoke } from "@tauri-apps/api/core";
import { RepositoryCache } from "./cache";

// Only repository IDs cross back into Git commands. Rust owns the paths.
export const client = {
  cache: new RepositoryCache(),
  async load() {
    const [paths, projects] = await Promise.all([
      invoke("repositories"),
      invoke("projects"),
    ]);
    // A path's position is its ID, so number them before skipping empty slots.
    return {
      repos: paths.flatMap((path, id) => (path ? { id, path } : [])),
      projects,
    };
  },
  async open() {
    const id = await invoke("open_repository");
    if (id === null) return null;
    return { id, path: (await invoke("repositories"))[id] };
  },
  saveProjects: (projects) => invoke("save_projects", { projects }),
  watch(id, refresh, onError) {
    const events = new Channel(refresh);
    const started = invoke("watch", { id, events });
    started.catch(onError);
    return () => {
      events.onmessage = () => {};
      started.then(() => invoke("unwatch", { key: events.id })).catch(() => {});
    };
  },
  status: (id) => invoke("status", { id }),
  sync: (id, action, remote, branch) =>
    invoke("sync_remote", { id, action, remote, branch }),
  branches: (id) => invoke("branches", { id }),
  switchBranches: (ids, branch, create) =>
    invoke("switch_branches", { ids, branch, create }),
  history: (id) => invoke("history", { id }),
  preview: (id, file, hash, staged = false) =>
    invoke("preview", { id, file, hash, staged }),
  applyHunk: (id, file, staged, expected) =>
    invoke("apply_hunk", { id, file, staged, expected }),
  stage: (id, file, staged) => invoke("stage", { id, file, staged }),
  stageAll: (id, staged) => invoke("stage_all", { id, staged }),
  commit: (id, message, expected) =>
    invoke("commit", { id, message, expected }),
};
