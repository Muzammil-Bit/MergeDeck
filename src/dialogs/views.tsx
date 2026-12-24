import { type MouseEvent, type SyntheticEvent, useEffect, useState } from "react";
import { Ellipsis, Plus, X } from "lucide-react";
import { Choice, Field, Form, Frame, Text } from "./Dialog";
import Add from "./Add";
import AvatarPicker from "./AvatarPicker";
import MergeView from "./Merge";
import NewBranch from "./NewBranch";
import Palette from "./Palette";
import ProjectView from "./Project";
import { NewPullRequest, Pulls } from "./Pulls";
import Settings from "./Settings";
import { ignores, licenses } from "./templates";
import { guessName, nameOf, parentOf, plural, problem, short } from "../data/repo";
import { type AvatarChoice, getSettings, setSettings, useSettings } from "../data/settings";
import { flat, showKey } from "../app/commands";
import type { Config as RepoConfig, Identity, Remote, Work, Worktree } from "../data/api";
import type { Branch, FormConfig, FormOption, Next, ViewArgs, ViewProps } from "../types";

const join = (folder: string, name: string) => (folder && name ? folder.replace(/[\\/]+$/, "") + "/" + name : folder);
const list = (values: string[]) => values.map((value) => ({ value, label: value || "None" }));

// "owner/name" is short for a repository on GitHub.
const addressOf = (text: string) => (/^[\w.-]+\/[\w.-]+$/.test(text.trim()) ? `https://github.com/${text.trim()}.git` : text.trim());

export function Clone({ client, close, added, url = "" }: Pick<ViewProps, "client" | "close" | "added"> & ViewArgs["clone"]) {
  const { cloneFolder } = useSettings();
  // Without an answer the address still works.
  const [picks, setPicks] = useState<FormOption[]>([]);
  useEffect(() => {
    client.git("cloneable").then((found) => setPicks(found.map(({ name, url, site }) => ({ value: url, label: name, hint: site }))), () => {});
  }, []);
  const config: FormConfig<{ url: string; path: string; branch: string }> = {
    title: "Clone a repository",
    fields: [
      {
        name: "url",
        label: "Address",
        value: url,
        placeholder: "https://github.com/owner/name or owner/name",
        hint: picks.length ? "Or type a part of the name to find it in your accounts." : undefined,
        picks,
        change: (url: string, all) => ({ path: join(parentOf(all.path) || cloneFolder, guessName(url)) }),
      },
      {
        name: "path",
        label: "Folder",
        type: "folder",
        title: "Choose where to clone to",
        value: cloneFolder && cloneFolder + "/" + guessName(url),
        change: (path: string, all, picked) => (picked ? { path: join(path, guessName(all.url)) } : {}),
      },
      { name: "branch", label: "Branch", placeholder: "The default branch" },
    ],
    confirm: "Clone",
    working: "Cloning…",
    validate: ({ url, path }) => !url.trim() || !path.trim(),
    run: ({ url, path, branch }, progress) => {
      const work = client.git("clone", { url: addressOf(url), path: path.trim(), branch: branch.trim() }, progress);
      const done: Work<Next> = work.then(async (id) => {
        setSettings({ cloneFolder: parentOf(path.trim()) });
        await added(id);
      });
      done.cancel = work.cancel;
      return done;
    },
  };
  return <Form client={client} close={close} config={config} />;
}

export function Create({
  client,
  close,
  added,
  path = "",
  name = "",
}: Pick<ViewProps, "client" | "close" | "added"> & ViewArgs["create"]) {
  const { cloneFolder } = useSettings();
  const [identity, setIdentity] = useState<Pick<Identity, "name" | "defaultBranch"> | null>(null);
  useEffect(() => {
    client.git("identity").then(setIdentity, () => setIdentity({ name: "", defaultBranch: "" }));
  }, []);
  if (!identity) return null;
  const config: FormConfig<{ name: string; description: string; folder: string; readme: boolean; ignore: string; license: string }> = {
    title: "Create a repository",
    text: path && "This folder is not a Git repository yet. Its files stay as they are.",
    fields: [
      { name: "name", label: "Name", value: name, placeholder: "my-project" },
      { name: "description", label: "Description", placeholder: "Optional" },
      ...(path ? [] : [{ name: "folder" as const, label: "Inside this folder", type: "folder" as const, value: cloneFolder }]),
      { name: "readme", type: "check", label: "Add a README", value: !path },
      { name: "ignore", label: "Ignore files of", type: "select", value: "", options: list(["", ...Object.keys(ignores)]) },
      { name: "license", label: "License", type: "select", value: "", options: list(["", ...Object.keys(licenses)]) },
    ],
    confirm: "Create repository",
    validate: (v) => !v.name.trim() || (!path && !v.folder.trim()),
    run: async (v) => {
      const id = await client.git("createRepository", {
        new: {
          path: path || join(v.folder.trim(), v.name.trim().replace(/[\\/:]+/g, "-")),
          name: v.name.trim(),
          description: v.description.trim(),
          readme: v.readme,
          ignore: ignores[v.ignore] ?? "",
          license: licenses[v.license]?.(new Date().getFullYear(), identity.name || v.name.trim()) ?? "",
          branch: identity.defaultBranch,
        },
      });
      if (!path) setSettings({ cloneFolder: v.folder.trim() });
      await added(id);
    },
  };
  return <Form client={client} close={close} config={config} />;
}

function useSaving(save: () => Promise<void>, close: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    busy,
    error,
    async submit(e: SyntheticEvent) {
      e.preventDefault();
      setBusy(true);
      setError(null);
      try {
        await save();
        close();
      } catch (e) {
        setError(problem(e).text);
        setBusy(false);
      }
    },
  };
}

function Buttons({ busy, close, label = "Save" }: { busy: boolean; close: () => void; label?: string }) {
  return (
    <div className="buttons">
      <button type="button" className="plain" disabled={busy} onClick={() => close()}>
        Cancel
      </button>
      <button className="primary" disabled={busy} aria-busy={busy}>
        <span>{busy ? "Saving…" : label}</span>
      </button>
    </div>
  );
}

function Tabs({
  tabs,
  tab,
  setTab,
  label,
}: {
  tabs: Record<string, string>;
  tab: string;
  setTab: (tab: string) => void;
  label: string;
}) {
  return (
    <div className="modes" role="tablist" aria-label={label}>
      {Object.entries(tabs).map(([key, name]) => (
        <button type="button" key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
          {name}
        </button>
      ))}
    </div>
  );
}

// Settings of one repository.
/** Only a remote that was just added can still get another name. */
type Editable = Omit<RepoConfig, "remotes"> & { remotes: (Remote & { fresh?: boolean })[] };

export function Config({
  client,
  repo,
  perform,
  close,
  tab: first = "avatar",
}: Pick<ViewProps, "client" | "perform" | "close"> & ViewArgs["config"]) {
  const [config, setConfig] = useState<Editable | null>(null);
  const [opened, setOpened] = useState<RepoConfig | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [tab, setTab] = useState(first);
  const [avatar, setAvatar] = useState<AvatarChoice | null>(getSettings().avatars[repo.id] ?? null);
  const [own, setOwn] = useState(false);
  const [pattern, setPattern] = useState("");
  const [lfs, setLfs] = useState<{ busy?: boolean; error?: string } | null>(null);
  const load = () =>
    client.git("config", { id: repo.id }).then(
      (found) => {
        setConfig(found);
        setOpened(found);
        setOwn(!!(found.person.name || found.person.email));
      },
      (e) => setFailed(problem(e).text),
    );
  useEffect(() => void load(), []);
  const { busy, error, submit } = useSaving(async () => {
    const { remotes, ignore, person: saved } = config!;
    const person = own ? saved : { name: "", email: "" };
    await perform(repo.id, () => client.git("saveConfig", { id: repo.id, config: { remotes, ignore, person }, opened: opened! }));
    const { [repo.id]: old = null, ...others } = getSettings().avatars;
    if (avatar !== old) setSettings({ avatars: avatar ? { ...others, [repo.id]: avatar } : others });
  }, close);
  if (!config)
    return (
      <Frame title={"Settings of " + repo.name} close={close} wide>
        <div className="settings">{failed ?? <span className="late">Loading…</span>}</div>
      </Frame>
    );
  const setRemote = (i: number, changes: Partial<Remote>) =>
    setConfig({ ...config, remotes: config.remotes.map((r, k) => (k === i ? { ...r, ...changes } : r)) });
  async function setUpLfs() {
    setLfs({ busy: true });
    try {
      await perform(repo.id, () => client.git("lfs", { id: repo.id, pattern }));
      const found = await client.git("config", { id: repo.id });
      setConfig((c) => c && { ...c, lfs: found.lfs });
      setPattern("");
      setLfs(null);
    } catch (e) {
      setLfs({ error: problem(e).text });
    }
  }
  return (
    <Frame title={"Settings of " + repo.name} close={() => !busy && close()} wide>
      <form onSubmit={submit}>
        <Tabs
          label="Settings"
          tabs={{ avatar: "Avatar", remotes: "Remotes", ignore: "Ignored files", person: "Name and email", lfs: "Git LFS" }}
          tab={tab}
          setTab={setTab}
        />
        <div className="settings">
          {tab === "avatar" && <AvatarPicker repo={repo} value={avatar} onChange={setAvatar} />}
          {tab === "remotes" && (
            <>
              {config.remotes.map((remote, i) => (
                <div key={i} className="remote">
                  <input
                    aria-label="Name of the remote"
                    placeholder="origin"
                    spellCheck={false}
                    value={remote.name}
                    readOnly={!remote.fresh}
                    onChange={(e) => setRemote(i, { name: e.target.value })}
                  />
                  <input
                    aria-label={"Address of " + (remote.name || "the remote")}
                    placeholder="https://github.com/owner/name.git"
                    spellCheck={false}
                    value={remote.url}
                    onChange={(e) => setRemote(i, { url: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon"
                    aria-label={"Remove " + remote.name}
                    onClick={() => setConfig({ ...config, remotes: config.remotes.filter((r) => r !== remote) })}
                  >
                    <X />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="plain"
                onClick={() =>
                  setConfig({
                    ...config,
                    remotes: [...config.remotes, { name: config.remotes.length ? "" : "origin", url: "", fresh: true }],
                  })
                }
              >
                <Plus /> Add remote
              </button>
            </>
          )}
          {tab === "ignore" && (
            <Field label="Files Git should ignore, one pattern per line" hint="Files that were committed before stay tracked.">
              {(id) => (
                <textarea
                  id={id}
                  className="mono"
                  rows={14}
                  spellCheck={false}
                  value={config.ignore}
                  onChange={(e) => setConfig({ ...config, ignore: e.target.value })}
                />
              )}
            </Field>
          )}
          {tab === "person" && (
            <>
              <Choice
                label="Commits in this repository are made by"
                value={own ? "own" : "global"}
                onChange={(value) => setOwn(value === "own")}
                options={[
                  {
                    value: "global",
                    label: "My usual name and email",
                    hint: [config.global.name, config.global.email].filter(Boolean).join(", ") || "Not set yet. You can set them in Merge Deck's settings.",
                  },
                  { value: "own", label: "Another name and email" },
                ]}
              />
              {own && (
                <>
                  <Text label="Name" value={config.person.name} onChange={(name) => setConfig({ ...config, person: { ...config.person, name } })} />
                  <Text label="Email" value={config.person.email} onChange={(email) => setConfig({ ...config, person: { ...config.person, email } })} />
                </>
              )}
            </>
          )}
          {tab === "lfs" && (
            <>
              <p>Git LFS keeps large files, such as videos or design files, out of the normal history.</p>
              {!config.lfs.installed ? (
                <p>It is not installed on this computer. You can get it from git-lfs.com.</p>
              ) : (
                <>
                  {config.lfs.patterns.length > 0 ? (
                    <ul className="names-list">
                      {config.lfs.patterns.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>No files of this repository use it yet.</p>
                  )}
                  <Text
                    label="Store these files with Git LFS"
                    hint="For example *.psd or videos/*. This adds the pattern to .gitattributes."
                    value={pattern}
                    placeholder="*.psd"
                    onChange={setPattern}
                  />
                  <button type="button" className="plain" disabled={lfs?.busy || (!pattern.trim() && config.lfs.ready)} onClick={setUpLfs}>
                    {pattern.trim() ? "Add pattern" : config.lfs.ready ? "Git LFS is set up" : "Set up Git LFS"}
                  </button>
                  {lfs?.error && <div role="alert">{lfs.error}</div>}
                </>
              )}
            </>
          )}
        </div>
        {error && <div role="alert">{error}</div>}
        <Buttons busy={busy} close={close} />
      </form>
    </Frame>
  );
}

export function Shortcuts({ commands, close }: Pick<ViewProps, "commands" | "close">) {
  const more = [
    ["Open the first to ninth repository", "CmdOrCtrl+1–9"],
    ["Commit from the summary", "CmdOrCtrl+Enter"],
    ["Include the selected files", "Space"],
    ["Discard the selected files", "CmdOrCtrl+Backspace"],
  ];
  return (
    <Frame title="Keyboard shortcuts" close={close} wide>
      <div className="settings shortcuts">
        {commands.map((menu) => {
          const items = flat([menu]).filter((item) => item.key);
          return (
            items.length > 0 && (
              <section key={menu.text}>
                <h3>{menu.text}</h3>
                {items.map((item) => (
                  <p key={item.id}>
                    {item.text.replace("…", "")}
                    <kbd>{showKey(item.key!)}</kbd>
                  </p>
                ))}
              </section>
            )
          );
        })}
        <section>
          <h3>Lists</h3>
          {more.map(([label, key]) => (
            <p key={label}>
              {label}
              <kbd>{showKey(key)}</kbd>
            </p>
          ))}
        </section>
      </div>
      <div className="buttons">
        <button className="primary" onClick={() => close()}>
          <span>Done</span>
        </button>
      </div>
    </Frame>
  );
}

export function Worktrees({
  client,
  repo,
  perform,
  act,
  ask,
  openMenu,
  close,
  added,
  openFolder,
  branch,
}: Pick<ViewProps, "client" | "perform" | "act" | "ask" | "openMenu" | "close" | "added" | "openFolder"> & ViewArgs["worktrees"]) {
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
          change: (name: string) => ({ path: join(beside, `${nameOf(repo.path)}-${name.trim().replace(/[^\w.-]+/g, "-")}`) }),
        },
        {
          name: "path",
          label: "Folder",
          type: "folder",
          value: join(beside, nameOf(repo.path) + "-" + (branch?.name.replace(/[^\w.-]+/g, "-") ?? "")),
        },
      ],
      confirm: "Create worktree",
      validate: (v) => !v.branch.trim() || !v.path.trim(),
      run: async (v) => {
        const name = v.branch.trim().replace(/\s+/g, "-");
        const id = await perform(repo.id, () =>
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
              await perform(repo.id, () => client.git("moveWorktree", { id: repo.id, path: tree.path, to: to.trim() }));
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
              await perform(repo.id, () => client.git("removeWorktree", { id: repo.id, path: tree.path, force }));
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

export { Form, Add as add, MergeView as merge, NewBranch as newBranch, Palette as palette, ProjectView as project, Settings as settings, Config as config, Clone as clone, Create as create, Worktrees as worktrees, Shortcuts as shortcuts, Pulls as pulls, NewPullRequest as newPull };
