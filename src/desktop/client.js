import { Channel, invoke } from "@tauri-apps/api/core";

// Only repository IDs cross back into Git commands. Rust owns the paths.
export const client = {
  repositories: () => invoke("repositories"),
  async open() {
    const id = await invoke("open_repository");
    if (id === null) return null;
    const paths = await client.repositories();
    return repository(paths[id], id);
  },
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
  remotes: (id) => invoke("remotes", { id }),
  sync: (id, action, remote, branch) =>
    invoke("sync_remote", { id, action, remote, branch }),
  branches: (id) => invoke("branches", { id }),
  switchBranch: (id, branch) => invoke("switch_branch", { id, branch }),
  history: (id) => invoke("history", { id }),
  preview: (id, file, hash, staged = false) =>
    invoke("preview", { id, file, hash, staged }),
  applyHunk: (id, file, staged, expected) =>
    invoke("apply_hunk", { id, file, staged, expected }),
  stage: (id, file, staged) => invoke("stage", { id, file, staged }),
  commit: (id, message, expected) =>
    invoke("commit", { id, message, expected }),
};

export function repository(path, id) {
  return {
    path,
    id,
    group: 0,
    name: path.split(/[\\/]/).pop() || path,
    branch: "—",
    color: ["#3669cb", "#167f83", "#c57932", "#827993"][id % 4],
    mode: "Changes",
    files: [],
    remotes: (id) => invoke("remotes", { id }),
    sync: (id, action, remote, branch) =>
      invoke("sync_remote", { id, action, remote, branch }),
    branches: (id) => invoke("branches", { id }),
    switchBranch: (id, branch) => invoke("switch_branch", { id, branch }),
    history: [],
  };
}
