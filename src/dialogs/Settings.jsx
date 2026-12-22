import { useEffect, useState } from "react";
import { AppWindow, GitBranch, GitCommitHorizontal, FileDiff, FolderGit2, Palette, ShieldCheck } from "lucide-react";
import { Form, Frame, Title } from "./Dialog";
import Projects from "./Projects";
import { Presence } from "./presence";
import { problem } from "../repo";
import { codeSizes, resetSettings, setSettings, useSettings } from "../settings";

// Which actions ask first. The keys are the `remember` names of the questions.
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

const themes = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];
const dates = [
  ["relative", "3 hours ago"],
  ["date", "Only the day"],
  ["full", "Day and time"],
];
const switches = [
  ["bring", "Bring them along"],
  ["stash", "Leave them in a stash"],
  ["ask", "Ask every time"],
];
const zooms = Array.from({ length: 15 }, (_, i) => (6 + i) / 10).map((n) => [n, Math.round(n * 100) + "%"]);
const tabs = [1, 2, 3, 4, 6, 8].map((n) => [n, n === 1 ? "1 space" : n + " spaces"]);
const sizes = codeSizes.map((n) => [n, n + " px"]);
const fetches = [
  [0, "Never"],
  [5, "Every 5 minutes"],
  [10, "Every 10 minutes"],
  [30, "Every 30 minutes"],
  [60, "Every hour"],
];
const limits = [
  [50, "Over 50 characters"],
  [72, "Over 72 characters"],
  [0, "Never"],
];

function Group({ title, note, children }) {
  return (
    <section>
      {title && <h3>{title}</h3>}
      <div className="group">{children}</div>
      {note && <small>{note}</small>}
    </section>
  );
}

// The name on the left, the control on the right.
function Row({ id, label, hint, children }) {
  return (
    <div className="setting">
      <label htmlFor={id}>
        {label}
        {hint && <small>{hint}</small>}
      </label>
      {children}
    </div>
  );
}

function Pick({ name, label, hint, options }) {
  const value = useSettings()[name];
  const id = "setting-" + name;
  return (
    <Row id={id} label={label} hint={hint}>
      <select
        id={id}
        value={value}
        onChange={(e) => setSettings({ [name]: typeof options[0][0] === "number" ? Number(e.target.value) : e.target.value })}
      >
        {options.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </Row>
  );
}

function Write({ id, label, hint, wide, onChange, children, ...props }) {
  return (
    <div className={wide ? "setting stacked" : "setting"}>
      <label htmlFor={id}>
        {label}
        {hint && <small>{hint}</small>}
      </label>
      <span className="with-button">
        <input id={id} spellCheck={false} autoComplete="off" {...props} onChange={(e) => onChange(e.target.value)} />
        {children}
      </span>
    </div>
  );
}

function Flip({ id, label, hint, checked, onChange }) {
  return (
    <Row id={id} label={label} hint={hint}>
      <input id={id} type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

function Switch({ name, ...rest }) {
  const value = useSettings()[name];
  return <Flip id={"setting-" + name} checked={value} onChange={(on) => setSettings({ [name]: on })} {...rest} />;
}

// A small picture of the app in each theme.
function Themes() {
  const { theme } = useSettings();
  return (
    <fieldset className="themes" aria-label="Theme">
      {themes.map(([value, label]) => (
        <label key={value}>
          <input type="radio" name="theme" checked={theme === value} onChange={() => setSettings({ theme: value })} />
          <span className={"theme-picture " + value} aria-hidden="true">
            {(value === "system" ? ["light", "dark"] : [value]).map((look) => (
              <span key={look} className={look}>
                <i />
                <b />
                <b />
                <b />
              </span>
            ))}
          </span>
          {label}
        </label>
      ))}
    </fieldset>
  );
}

function Appearance() {
  return (
    <>
      <section>
        <h3>Theme</h3>
        <Themes />
      </section>
      <Group title="Reading">
        <Pick name="zoom" label="Size of everything" options={zooms} />
        <Pick name="dates" label="Dates" options={dates} />
        <Switch name="underline" label="Underline links" />
        <Switch name="motion" label="Animations" />
      </Group>
    </>
  );
}

function Diffs() {
  const { codeFont, colours, signs, tabSize } = useSettings();
  const k = colours ? "k" : "";
  const f = colours ? "f" : "";
  return (
    <>
      <div className={"code sample-code" + (signs ? " signs" : "")} style={{ "--tab": tabSize }} aria-hidden="true">
        <div className="line">
          <span><span className={k}>function</span> <span className={f}>total</span>(items) {"{"}</span>
        </div>
        <div className="line del">
          <span>{"\t"}<span className={k}>return</span> items.<span className="changed">size</span>;</span>
        </div>
        <div className="line add">
          <span>{"\t"}<span className={k}>return</span> items.<span className="changed">length</span>;</span>
        </div>
      </div>
      <Group title="Text">
        <Pick name="codeSize" label="Size" options={sizes} />
        <Write
          id="setting-codeFont"
          label="Font"
          hint="Any fixed-width font on this computer"
          placeholder="Standard"
          value={codeFont}
          onChange={(codeFont) => setSettings({ codeFont })}
        />
        <Pick name="tabSize" label="Tab size" options={tabs} />
        <Switch name="colours" label="Colour the code" />
      </Group>
      <Group title="Changes">
        <Switch name="split" label="Side by side" hint="The old version on the left, the new one on the right" />
        <Switch name="quiet" label="Hide whitespace changes" hint="Single lines cannot be staged while this is on" />
        <Switch name="signs" label="Show + and −" hint="Tells added and removed lines apart without colour" />
      </Group>
    </>
  );
}

function Commits({ identity, change }) {
  return (
    <>
      {identity && (
        <Group title="You" note="Written into every commit you make. A repository can use others in its own settings.">
          <Write id="setting-name" label="Name" value={identity.name} onChange={(name) => change({ name })} />
          <Write id="setting-email" label="Email" value={identity.email} onChange={(email) => change({ email })} />
        </Group>
      )}
      <Group title="Messages">
        <Pick name="summaryLimit" label="Warn about long summaries" options={limits} />
        <Switch name="signOff" label="Sign off every commit" hint="Adds a “Signed-off-by” line with your name" />
      </Group>
    </>
  );
}

function Branches({ identity, change }) {
  return (
    <>
      <Group title="Switching">
        <Pick name="switching" label="Uncommitted changes" hint="When you switch to another branch" options={switches} />
      </Group>
      <Group title="Syncing">
        <Pick name="fetchEvery" label="Look for new commits" hint="In all repositories of the open project" options={fetches} />
      </Group>
      {identity && (
        <Group title="New repositories">
          <Write
            id="setting-branch"
            label="First branch"
            placeholder="main"
            value={identity.defaultBranch}
            onChange={(defaultBranch) => change({ defaultBranch })}
          />
        </Group>
      )}
    </>
  );
}

function AppPick({ client, name, label, terminal }) {
  const value = useSettings()[name];
  const [found, setFound] = useState(null);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    client.git("tools").then((tools) => setFound(tools[terminal ? "terminals" : "editors"]), () => setFound([]));
  }, []);
  const custom = typing || (found && value && !found.includes(value));
  const id = "setting-" + name;
  return (
    <>
      <Row id={id} label={label}>
        <select
          id={id}
          value={custom ? "custom" : value}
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
      </Row>
      {custom && (
        <Write
          wide
          id={id + "-command"}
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

function Tools({ client }) {
  const { cloneFolder } = useSettings();
  return (
    <>
      <Group title="Open repositories in">
        <AppPick client={client} name="editor" label="Editor" />
        <AppPick client={client} name="terminal" label="Terminal" terminal />
      </Group>
      <Group title="New repositories">
        <Write
          wide
          id="setting-clone"
          label="Folder"
          hint="Clone and create start here"
          placeholder="The one you used last"
          value={cloneFolder}
          onChange={(cloneFolder) => setSettings({ cloneFolder })}
        >
          {client.pickFolder && (
            <button
              type="button"
              className="plain"
              onClick={async () => {
                const folder = await client.pickFolder("Choose a folder for new repositories");
                if (folder) setSettings({ cloneFolder: folder });
              }}
            >
              Choose…
            </button>
          )}
        </Write>
      </Group>
    </>
  );
}

function Confirmations() {
  const { silent } = useSettings();
  return (
    <Group title="Ask before">
      {Object.entries(questions).map(([key, label]) => (
        <Flip
          key={key}
          id={"ask-" + key}
          label={label}
          checked={!silent[key]}
          onChange={(on) => setSettings({ silent: { ...silent, [key]: !on } })}
        />
      ))}
    </Group>
  );
}

const sections = {
  appearance: ["Appearance", Palette, Appearance],
  projects: ["Projects", FolderGit2, Projects],
  diffs: ["Diffs", FileDiff, Diffs],
  commits: ["Commits", GitCommitHorizontal, Commits],
  branches: ["Branches", GitBranch, Branches],
  tools: ["Apps and folders", AppWindow, Tools],
  confirmations: ["Confirmations", ShieldCheck, Confirmations],
};
const order = Object.keys(sections);
let last = order[0];

// Everything applies at once. Git's own settings are written when the dialog closes.
export default function Settings({ client, act, openMenu, manage, close, tab: first }) {
  const [tab, setTab] = useState(first ?? last);
  const [identity, setIdentity] = useState(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [asking, setAsking] = useState(false);
  const [over, setOver] = useState(null);
  useEffect(() => {
    client.git("identity").then(setIdentity, () => {});
  }, []);
  last = tab;
  const change = (changes) => {
    setTouched(true);
    setError(null);
    setIdentity({ ...identity, ...changes });
  };
  async function finish(e) {
    e?.preventDefault();
    if (busy) return;
    // What cannot be saved must not lock anybody in.
    if (!touched || (error && !e)) return close();
    setBusy(true);
    try {
      await client.git("saveIdentity", {
        identity: {
          ...identity,
          name: identity.name.trim(),
          email: identity.email.trim(),
          defaultBranch: identity.defaultBranch.trim(),
        },
      });
      close();
    } catch (e) {
      setError(problem(e).text);
      setBusy(false);
    }
  }
  function keys(e) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = order[(order.indexOf(tab) + step + order.length) % order.length];
    setTab(next);
    e.currentTarget.querySelector(`[data-tab="${next}"]`).focus();
  }
  const [title, , Section] = sections[tab];
  const openOver = (next) => setOver({ key: performance.now(), ...next });
  const Over = over?.name ? manage.views[over.name] : Form;
  return (
    <Frame close={() => finish()} look="prefs">
      <nav>
        <Title className="dialog-title">Settings</Title>
        <div role="tablist" aria-label="Settings" aria-orientation="vertical" onKeyDown={keys}>
          {order.map((key) => {
            const [name, Icon] = sections[key];
            return (
              <button
                key={key}
                data-tab={key}
                role="tab"
                aria-selected={tab === key}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => setTab(key)}
              >
                <Icon />
                {name}
              </button>
            );
          })}
        </div>
        <span className="grow" />
        {asking ? (
          <div className="restore">
            <small>Restore every page? Your name and email stay.</small>
            <button className="link" onClick={() => (resetSettings(), setAsking(false))}>
              Restore
            </button>
            <button className="link" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button className="quiet" onClick={() => setAsking(true)}>
            Restore defaults…
          </button>
        )}
      </nav>
      <form onSubmit={finish}>
        <div className="prefs-page" role="tabpanel" aria-label={title} key={tab}>
          <h2>{title}</h2>
          <Section {...{ client, act, openMenu, manage, openOver, identity, change }} leave={() => finish()} />
        </div>
        <div className="buttons">
          {error && <div role="alert">{error}</div>}
          <button className="primary" disabled={busy} aria-busy={busy}>
            <span>{busy ? "Saving…" : "Done"}</span>
          </button>
        </div>
      </form>
      {/* Outside of the form, because React hands its submit on to every form around it. */}
      {over && (
        <Presence value={{ over: true, closing: over.closing, gone: () => setOver((now) => (now?.key === over.key ? null : now)) }}>
          <Over
            key={over.key}
            client={client}
            config={over.config}
            perform={act.perform}
            added={manage.added}
            {...over.props}
            close={(next) =>
              next?.title ? openOver({ config: next }) : setOver((now) => (now?.key === over.key ? { ...now, closing: true } : now))
            }
          />
        </Presence>
      )}
    </Frame>
  );
}
