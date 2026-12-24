import { type MouseEvent, useEffect, useState } from "react";
import { Ellipsis } from "lucide-react";
import { Frame } from "./Dialog";
import { joinPath, nameOf, parentOf, plural, problem, short } from "../data/repo";
import type { Worktree } from "../data/api";
import type { Branch, Next, ViewArgs, ViewProps } from "../types";

export default function Worktrees({
  client,
  repo,
  act,
  ask,
  openMenu,
  close,
  added,
  openFolder,
  branch,
}: Pick<ViewProps, "client" | "act" | "ask" | "openMenu" | "close" | "added" | "openFolder"> & ViewArgs["worktrees"]) {
  const [trees, setTrees] = useState<Worktree[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => client.git("worktrees", { id: repo.id }).then(setTrees, (e) => setError(problem(e).text));
  useEffect(() => void load(), [repo.seen]);
  const beside = parentOf(repo.path);
  const again = () => act.openView("worktrees", { repo });
  const add = (branch: Branch | null) =>
    ask<{ branch: string; path: string }>({
      title: "New worktree",
      text: "A second folder of the same repository, so two branches can be open at once.",
      fields: [
        {
          name: "branch",
          label: branch ? "Branch" : "New branch",
          value: branch?.name ?? "",
          placeholder: "feature/new-idea",
          change: (name: string) => ({ path: joinPath(beside, `${nameOf(repo.path)}-${name.trim().replace(/[^\w.-]+/g, "-")}`) }),
        },
        {
          name: "path",
          label: "Folder",
          type: "folder",
          value: joinPath(beside, nameOf(repo.path) + "-" + (branch?.name.replace(/[^\w.-]+/g, "-") ?? "")),
        },
      ],
      confirm: "Create worktree",
      validate: (v) => !v.branch.trim() || !v.path.trim(),
      run: async (v) => {
        const name = v.branch.trim().replace(/\s+/g, "-");
        const id = await act.perform(repo.id, () =>
          client.git("addWorktree", { id: repo.id, path: v.path.trim(), branch: name, create: branch?.name !== name }),
        );
        await added(id);
      },
    });
  useEffect(() => {
    if (branch) add(branch);
  }, []);
  if (branch) return null;
  function menu(e: MouseEvent<HTMLElement>, tree: Worktree) {
    openMenu(e, [
      {
        text: "Move…",
        off: tree.main,
        run: () =>
          ask<{ to: string }>({
            title: "Move this worktree",
            fields: [{ name: "to", label: "New folder", value: tree.path }],
            confirm: "Move",
            validate: ({ to }) => !to.trim() || to.trim() === tree.path,
            run: async ({ to }) => {
              await act.perform(repo.id, () => client.git("moveWorktree", { id: repo.id, path: tree.path, to: to.trim() }));
              await act.movedFolder(tree.path, to.trim());
              again();
            },
          }),
      },
      {
        text: "Remove…",
        danger: true,
        off: tree.main || tree.locked,
        run: () => {
          const run = (force: boolean) => async (): Promise<Next> => {
            try {
              await act.perform(repo.id, () => client.git("removeWorktree", { id: repo.id, path: tree.path, force }));
            } catch (e) {
              if (force || problem(e).code !== "dirty") throw e;
              return {
                title: "Delete uncommitted changes, too?",
                text: `${nameOf(tree.path)} has changes that are not committed. They are deleted for good.`,
                confirm: "Delete everything",
                danger: true,
                run: run(true),
              };
            }
            await act.removedFolder(tree.path);
            again();
          };
          ask({
            title: `Remove ${nameOf(tree.path)}?`,
            text: "The folder is deleted. Its branch and commits stay in the repository.",
            confirm: "Remove worktree",
            danger: true,
            run: run(false),
          });
        },
      },
    ]);
  }
  return (
    <Frame title={"Worktrees of " + repo.name} close={close} wide>
      <div className="settings">
        {error && <div role="alert">{error}</div>}
        {!trees && !error && <span className="late">Loading…</span>}
        {trees?.map((tree) => (
          <div key={tree.path} className="line-option">
            <button className="option" disabled={tree.missing} title={tree.path} onClick={() => (close(), openFolder(tree.path))}>
              <span className="names">
                <b>{nameOf(tree.path)}</b>
                <small>
                  {tree.branch ?? "Commit " + short(tree.head)}
                  {tree.main && " · the repository itself"}
                  {tree.missing && " · folder is missing"}
                </small>
              </span>
              {tree.path === repo.path && <span className="meta">Open</span>}
            </button>
            {!tree.main && (
              <button className="icon more" aria-label={"More for " + nameOf(tree.path)} onClick={(e) => menu(e, tree)}>
                <Ellipsis />
              </button>
            )}
          </div>
        ))}
        {trees?.length === 1 && <p>A worktree is a second folder of the same repository. Use it to work on two branches at once.</p>}
      </div>
      <div className="buttons">
        <small>{trees && plural(trees.length, "folder")}</small>
        <button className="plain" onClick={() => close()}>
          Close
        </button>
        <button className="primary" onClick={() => add(null)}>
          <span>New worktree…</span>
        </button>
      </div>
    </Frame>
  );
}
