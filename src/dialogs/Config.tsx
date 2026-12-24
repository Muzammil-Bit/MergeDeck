import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import AvatarPicker from "./AvatarPicker";
import { Choice, Field, Frame, Text } from "./Dialog";
import { useSaving } from "./saving";
import { keysOf } from "../data/keys";
import { problem } from "../data/repo";
import { type AvatarChoice, getSettings, setSettings } from "../data/settings";
import type { Config as RepoConfig, Remote } from "../data/api";
import type { ViewArgs, ViewProps } from "../types";

const tabs = { avatar: "Avatar", remotes: "Remotes", ignore: "Ignored files", person: "Name and email", lfs: "Git LFS" };
export type ConfigTab = keyof typeof tabs;

function Tabs<T extends string>({
  tabs,
  tab,
  setTab,
  label,
}: {
  tabs: Record<T, string>;
  tab: T;
  setTab: (tab: T) => void;
  label: string;
}) {
  const keys = keysOf(tabs);
  return (
    <div className="modes sliding" role="tablist" aria-label={label} style={{ "--count": keys.length, "--at": keys.indexOf(tab) }}>
      {keys.map((key) => (
        <button type="button" key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
          {tabs[key]}
        </button>
      ))}
    </div>
  );
}

// Settings of one repository.
/** Only a remote that was just added can still get another name. */
type Editable = Omit<RepoConfig, "remotes"> & { remotes: (Remote & { fresh?: boolean })[] };

export default function Config({
  client,
  repo,
  act,
  close,
  tab: first = "avatar",
}: Pick<ViewProps, "client" | "act" | "close"> & ViewArgs["config"]) {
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
    await act.perform(repo.id, () => client.git("saveConfig", { id: repo.id, config: { remotes, ignore, person }, opened: opened! }));
    const { [repo.id]: old = null, ...others } = getSettings().avatars;
    if (avatar !== old) setSettings({ avatars: avatar ? { ...others, [repo.id]: avatar } : others });
  }, close, !!config);
  const setRemote = (i: number, changes: Partial<Remote>) =>
    setConfig((c) => c && { ...c, remotes: c.remotes.map((r, k) => (k === i ? { ...r, ...changes } : r)) });
  async function setUpLfs() {
    setLfs({ busy: true });
    try {
      await act.perform(repo.id, () => client.git("lfs", { id: repo.id, pattern }));
      const found = await client.git("config", { id: repo.id });
      setConfig((c) => c && { ...c, lfs: found.lfs });
      setPattern("");
      setLfs(null);
    } catch (e) {
      setLfs({ error: problem(e).text });
    }
  }
  return (
    <Frame title={"Settings of " + repo.name} close={() => !busy && close()} wide initialFocus={() => "dialog"}>
      <form onSubmit={submit}>
        <Tabs
          label="Settings"
          tabs={tabs}
          tab={tab}
          setTab={setTab}
        />
        <div className="settings steady">
          {failed ?? (tab !== "avatar" && !config && <span className="late">Loading…</span>)}
          {!failed && tab === "avatar" && <AvatarPicker repo={repo} value={avatar} onChange={setAvatar} />}
          {config && tab === "remotes" && (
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
          {config && tab === "ignore" && (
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
          {config && tab === "person" && (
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
          {config && tab === "lfs" && (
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
        <div className="buttons">
          <button type="button" className="plain" disabled={busy} onClick={() => close()}>
            Cancel
          </button>
          {/* Loading takes a moment. Turning grey for it would make the button flicker, so until then it only does nothing. */}
          <button className="primary" disabled={busy || !!failed} aria-busy={busy}>
            <span>{busy ? "Saving…" : "Save"}</span>
          </button>
        </div>
      </form>
    </Frame>
  );
}
