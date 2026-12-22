import { useEffect, useState } from "react";
import { Ellipsis, Plus, X } from "lucide-react";
import { Choice, Field, Form, Frame, Toggle } from "./Dialog";
import MergeView from "./Merge";
import { ignores, licenses } from "./templates";
import { nameOf, plural, problem, short } from "../repo";
import { setSettings, useSettings } from "../settings";
import { flat, showKey } from "../commands";

const join = (folder, name) => (folder && name ? folder.replace(/[\\/]+$/, "") + "/" + name : folder);
const parentOf = (path) => path.replace(/[\\/][^\\/]*$/, "");
const list = (values) => values.map((value) => ({ value, label: value || "None" }));

// "owner/name" is short for a repository on GitHub.
const addressOf = (text) => (/^[\w.-]+\/[\w.-]+$/.test(text.trim()) ? `https://github.com/${text.trim()}.git` : text.trim());
const guessName = (url) => nameOf(url.trim().replace(/[\\/]+$/, "").replace(/\.git$/, "").replace(/^.*:/, "/$&"));

export function Clone({ client, close, added }) {
  const { cloneFolder } = useSettings();
  return (
    <Form
      client={client}
      close={close}
      config={{
        title: "Clone a repository",
        fields: [
          {
            name: "url",
            label: "Address",
            placeholder: "https://github.com/owner/name or owner/name",
            change: (url, all) => ({ path: join(parentOf(all.path) || cloneFolder, guessName(url)) }),
          },
          {
            name: "path",
            label: "Folder",
            type: "folder",
            title: "Choose where to clone to",
            value: cloneFolder && cloneFolder + "/",
            change: (path, all, picked) => (picked ? { path: join(path, guessName(all.url)) } : {}),
          },
          { name: "branch", label: "Branch", placeholder: "The default branch" },
        ],
        confirm: "Clone",
        working: "Cloning…",
        validate: ({ url, path }) => !url.trim() || !path.trim(),
        run: ({ url, path, branch }, progress) => {
          const work = client.git("clone", { url: addressOf(url), path: path.trim(), branch: branch.trim() }, progress);
          const done = work.then(async (id) => {
            setSettings({ cloneFolder: parentOf(path.trim()) });
            await added(id);
          });
          done.cancel = work.cancel;
          return done;
        },
      }}
    />
  );
}

export function Create({ client, close, added, path = "", name = "" }) {
  const { cloneFolder } = useSettings();
  const [identity, setIdentity] = useState(null);
  useEffect(() => {
    client.git("identity").then(setIdentity, () => setIdentity({ name: "", defaultBranch: "" }));
  }, []);
  if (!identity) return null;
  return (
    <Form
      client={client}
      close={close}
      config={{
        title: "Create a repository",
        text: path && "This folder is not a Git repository yet. Its files stay as they are.",
        fields: [
          { name: "name", label: "Name", value: name, placeholder: "my-project" },
          { name: "description", label: "Description", placeholder: "Optional" },
          !path && { name: "folder", label: "Inside this folder", type: "folder", value: cloneFolder },
          { name: "readme", type: "check", label: "Add a README", value: !path },
          { name: "ignore", label: "Ignore files of", type: "select", value: "", options: list(["", ...Object.keys(ignores)]) },
          { name: "license", label: "License", type: "select", value: "", options: list(["", ...Object.keys(licenses)]) },
        ].filter(Boolean),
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
      }}
    />
  );
}

function useSaving(save, close) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  return {
    busy,
    error,
    async submit(e) {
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

function Buttons({ busy, close, label = "Save" }) {
  return (
    <div className="buttons">
      <button type="button" className="plain" disabled={busy} onClick={() => close()}>
        Cancel
      </button>
      <button className="primary" disabled={busy}>
        <span>{busy ? "Saving…" : label}</span>
      </button>
    </div>
  );
}

function Text({ label, hint, ...props }) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <input id={id} spellCheck={false} autoComplete="off" {...props} onChange={(e) => props.onChange(e.target.value)} />}
    </Field>
  );
}

function Tabs({ tabs, tab, setTab, label }) {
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
export function Config({ client, repo, perform, close }) {
  const [config, setConfig] = useState(null);
  const [failed, setFailed] = useState(null);
  const [tab, setTab] = useState("remotes");
  const [own, setOwn] = useState(false);
  const [pattern, setPattern] = useState("");
  const [lfs, setLfs] = useState(null);
  const load = () =>
    client.git("config", { id: repo.id }).then(
      (found) => {
        setConfig(found);
        setOwn(!!(found.person.name || found.person.email));
      },
      (e) => setFailed(problem(e).text),
    );
  useEffect(() => void load(), []);
  const { busy, error, submit } = useSaving(async () => {
    const { remotes, ignore } = config;
    const person = own ? config.person : { name: "", email: "" };
    await perform(repo.id, () => client.git("saveConfig", { id: repo.id, config: { remotes, ignore, person } }));
  }, close);
  if (!config)
    return (
      <Frame title={"Settings of " + repo.name} close={close} wide>
        <div className="settings">{failed ?? <span className="late">Loading…</span>}</div>
      </Frame>
    );
  const setRemote = (i, changes) =>
    setConfig({ ...config, remotes: config.remotes.map((r, k) => (k === i ? { ...r, ...changes } : r)) });
  async function setUpLfs() {
    setLfs({ busy: true });
    try {
      await perform(repo.id, () => client.git("lfs", { id: repo.id, pattern }));
      const found = await client.git("config", { id: repo.id });
      setConfig((c) => ({ ...c, lfs: found.lfs }));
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
          tabs={{ remotes: "Remotes", ignore: "Ignored files", person: "Name and email", lfs: "Git LFS" }}
          tab={tab}
          setTab={setTab}
        />
        <div className="settings">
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
                    hint: [config.global.name, config.global.email].filter(Boolean).join(", ") || "Not set yet. You can set them in Relay's settings.",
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

const questions = {
  discard: "Discarding files",
  discardLines: "Discarding lines",
  undo: "Undoing a commit",
  force: "Force pushing",
  reset: "Resetting a branch",
  rewrite: "Reordering pushed commits",
  amendPushed: "Amending a pushed commit",
  checkout: "Checking out a commit",
  dropStash: "Discarding a stash",
  hidden: "Committing files the filter hides",
};

function App({ client, name, label, terminal, value }) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    client.git("tools").then((tools) => setFound(tools[terminal ? "terminals" : "editors"]), () => setFound([]));
  }, []);
  const custom = found && value && !found.includes(value);
  const [typing, setTyping] = useState(false);
  return (
    <>
      <Field label={label}>
        {(id) => (
          <select
            id={id}
            value={typing || custom ? "custom" : value}
            onChange={(e) => {
              setTyping(e.target.value === "custom");
              if (e.target.value !== "custom") setSettings({ [name]: e.target.value });
            }}
          >
            <option value="">{found?.length ? `Automatic (${found[0]})` : "Automatic"}</option>
            {found?.map((app) => (
              <option key={app} value={app}>
                {app}
              </option>
            ))}
            <option value="custom">Another app…</option>
          </select>
        )}
      </Field>
      {(typing || custom) && (
        <Text
          label="Command"
          hint="A program or an .app, with options if you like. % stands for the file or folder."
          placeholder={terminal ? "/Applications/Rio.app" : "/usr/local/bin/subl --add %"}
          value={found?.includes(value) ? "" : value}
          onChange={(text) => setSettings({ [name]: text })}
        />
      )}
    </>
  );
}

const themes = { system: "Same as the system", light: "Light", dark: "Dark" };
const dates = { relative: "3 hours ago", date: "Only the day", full: "Day and time" };
const options = (map) => Object.entries(map).map(([value, label]) => ({ value, label }));

// Settings of the app. All but the Git identity apply at once.
export function Settings({ client, close, tab: first = "general" }) {
  const settings = useSettings();
  const [tab, setTab] = useState(first);
  const [identity, setIdentity] = useState(null);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    client.git("identity").then(setIdentity, () => {});
  }, []);
  const change = (changes) => {
    setTouched(true);
    setIdentity({ ...identity, ...changes });
  };
  const { busy, error, submit } = useSaving(async () => {
    if (touched) await client.git("saveIdentity", { identity });
  }, close);
  return (
    <Frame title="Settings" close={() => !busy && close()} wide>
      <form onSubmit={submit}>
        <Tabs
          label="Settings"
          tabs={{ general: "General", git: "Git", integrations: "Editor and terminal", prompts: "Questions", access: "Accessibility" }}
          tab={tab}
          setTab={setTab}
        />
        <div className="settings">
          {tab === "general" && (
            <>
              <Choice label="Theme" value={settings.theme} options={options(themes)} onChange={(theme) => setSettings({ theme })} />
              <Choice label="Dates" value={settings.dates} options={options(dates)} onChange={(dates) => setSettings({ dates })} />
              <Field label="Tab size in diffs">
                {(id) => (
                  <select id={id} value={settings.tabSize} onChange={(e) => setSettings({ tabSize: Number(e.target.value) })}>
                    {[1, 2, 3, 4, 6, 8].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                )}
              </Field>
            </>
          )}
          {tab === "git" && (
            <>
              {identity && (
                <>
                  <Text label="Name" hint="Written into every commit you make." value={identity.name} onChange={(name) => change({ name })} />
                  <Text label="Email" value={identity.email} onChange={(email) => change({ email })} />
                  <Text label="Default branch of new repositories" placeholder="main" value={identity.defaultBranch} onChange={(defaultBranch) => change({ defaultBranch })} />
                </>
              )}
              <Choice
                label="When you switch branches with uncommitted changes"
                value={settings.switching}
                onChange={(switching) => setSettings({ switching })}
                options={[
                  { value: "bring", label: "Bring them along" },
                  { value: "stash", label: "Leave them on the old branch, in a stash" },
                  { value: "ask", label: "Ask every time" },
                ]}
              />
              <Toggle
                label="Fetch in the background"
                hint="Every ten minutes, so you see new commits without asking for them."
                checked={settings.autoFetch}
                onChange={(autoFetch) => setSettings({ autoFetch })}
              />
            </>
          )}
          {tab === "integrations" && (
            <>
              <App client={client} name="editor" label="Editor" value={settings.editor} />
              <App client={client} name="terminal" label="Terminal" terminal value={settings.terminal} />
            </>
          )}
          {tab === "prompts" && (
            <fieldset className="choice">
              <legend>Ask before</legend>
              {Object.entries(questions).map(([key, label]) => (
                <Toggle
                  key={key}
                  label={label}
                  checked={!settings.silent[key]}
                  onChange={(on) => setSettings({ silent: { ...settings.silent, [key]: !on } })}
                />
              ))}
            </fieldset>
          )}
          {tab === "access" && (
            <>
              <Toggle label="Show + and − in diffs" hint="Tells added and removed lines apart without colour." checked={settings.signs} onChange={(signs) => setSettings({ signs })} />
              <Toggle label="Underline links" checked={settings.underline} onChange={(underline) => setSettings({ underline })} />
              <Toggle label="Animations" checked={settings.motion} onChange={(motion) => setSettings({ motion })} />
              <Field label="Size of everything">
                {(id) => (
                  <select id={id} value={settings.zoom} onChange={(e) => setSettings({ zoom: Number(e.target.value) })}>
                    {[0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.5, 1.75, 2].map((n) => (
                      <option key={n} value={n}>
                        {Math.round(n * 100)}%
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </>
          )}
        </div>
        {error && <div role="alert">{error}</div>}
        <div className="buttons">
          <button className="primary" disabled={busy}>
            <span>Done</span>
          </button>
        </div>
      </form>
    </Frame>
  );
}

export function Shortcuts({ commands, close }) {
  const more = [
    ["Open the first to ninth repository", "CmdOrCtrl+1–9"],
    ["Commit from the summary", "CmdOrCtrl+Enter"],
    ["Stage the selected files", "Space"],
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
                    <kbd>{showKey(item.key)}</kbd>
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

export function Worktrees({ client, repo, perform, act, ask, openMenu, close, added, openFolder, branch }) {
  const [trees, setTrees] = useState(null);
  const [error, setError] = useState(null);
  const load = () => client.git("worktrees", { id: repo.id }).then(setTrees, (e) => setError(problem(e).text));
  useEffect(() => void load(), [repo.seen]);
  const beside = parentOf(repo.path);
  const again = () => act.openView("worktrees", { repo });
  const add = (branch) =>
    ask({
      title: "New worktree",
      text: "A second folder of the same repository, so two branches can be open at once.",
      fields: [
        {
          name: "branch",
          label: branch ? "Branch" : "New branch",
          value: branch?.name ?? "",
          placeholder: "feature/new-idea",
          change: (name) => ({ path: join(beside, `${nameOf(repo.path)}-${name.trim().replace(/[^\w.-]+/g, "-")}`) }),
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
  function menu(e, tree) {
    openMenu(e, [
      {
        text: "Move…",
        off: tree.main,
        run: () =>
          ask({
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
          const run = (force) => async () => {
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

export { Form, MergeView as merge, Settings as settings, Config as config, Clone as clone, Create as create, Worktrees as worktrees, Shortcuts as shortcuts };
