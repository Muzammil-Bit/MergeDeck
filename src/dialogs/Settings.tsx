import { type ComponentProps, type ComponentType, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type LucideIcon, AppWindow, GitBranch, GitCommitHorizontal, FileDiff, FolderGit2, Palette, Search, ShieldCheck, X } from "lucide-react";
import { Form, Frame, Title } from "./Dialog";
import Projects from "./Projects";
import { Target, useTarget } from "./target";
import { NoMatch } from "../ui/Empty";
import { Presence } from "../ui/presence";
import { homely, problem } from "../data/repo";
import { type Settings as Values, codeSizes, resetSettings, setSettings, useSettings } from "../data/settings";
import type { Identity } from "../data/api";
import type { Client, FormConfig, Next, NextDialog, OpenDialog, ViewArgs, ViewProps } from "../types";

/** The names of all settings with this type of value. */
type Named<T> = { [K in keyof Values]: Values[K] extends T ? K : never }[keyof Values];
type Options<K extends keyof Values> = [value: Values[K], label: string][];

interface SectionProps extends Pick<ViewProps, "client" | "act" | "openMenu" | "manage"> {
  openOver: (next: NextDialog) => void;
  leave: () => void;
  /** Missing until Git answered. */
  identity: Identity | null;
  change: (changes: Partial<Identity>) => void;
}

type Tab = "appearance" | "projects" | "diffs" | "commits" | "branches" | "tools" | "confirmations";
interface About {
  tab: Tab;
  label: string;
  hint?: string;
  /** Other words people search for. */
  words?: string;
  /** Only there once Git answered. */
  git?: boolean;
}

// Every setting. The rows and the search both take their text from here, so nothing can be missing from the search.
const catalog = {
  theme: { tab: "appearance", label: "Theme", words: "dark light system mode colour color" },
  zoom: { tab: "appearance", label: "Size of everything", words: "zoom scale bigger smaller text percent" },
  dates: { tab: "appearance", label: "Dates", words: "time relative ago day" },
  underline: { tab: "appearance", label: "Underline links" },
  motion: { tab: "appearance", label: "Animations", words: "motion reduce" },
  faces: {
    tab: "appearance",
    label: "Profile pictures",
    hint: "Asks GitHub for them with the emails of commit authors. Only in repositories on GitHub.",
    words: "avatars faces privacy",
  },
  projects: { tab: "projects", label: "Projects", words: "new create edit remove group" },
  repositories: { tab: "projects", label: "Repositories", words: "add clone create locate rename remove folder" },
  codeSize: { tab: "diffs", label: "Size", words: "code text font bigger smaller px" },
  codeFont: { tab: "diffs", label: "Font", hint: "Any fixed-width font on this computer", words: "code typeface monospace" },
  tabSize: { tab: "diffs", label: "Tab size", words: "spaces indent width" },
  colours: { tab: "diffs", label: "Colour the code", words: "color syntax highlighting" },
  split: { tab: "diffs", label: "Side by side", hint: "The old version on the left, the new one on the right", words: "split columns" },
  quiet: { tab: "diffs", label: "Hide whitespace changes", hint: "Single lines cannot be included while this is on", words: "spaces ignore" },
  signs: { tab: "diffs", label: "Show + and −", hint: "Tells added and removed lines apart without colour", words: "plus minus - signs color" },
  name: { tab: "commits", label: "Name", words: "you author identity user", git: true },
  email: { tab: "commits", label: "Email", words: "you author identity address", git: true },
  summaryLimit: { tab: "commits", label: "Warn about long summaries", words: "message length limit characters 50 72" },
  signOff: { tab: "commits", label: "Sign off every commit", hint: "Adds a “Signed-off-by” line with your name", words: "message" },
  switching: {
    tab: "branches",
    label: "Uncommitted changes",
    hint: "When you switch to another branch",
    words: "switching stash bring local",
  },
  fetchEvery: {
    tab: "branches",
    label: "Look for new commits",
    hint: "In all repositories of the open project",
    words: "fetch automatic sync syncing remote minutes",
  },
  defaultBranch: { tab: "branches", label: "First branch", words: "new repositories default main master init", git: true },
  editor: { tab: "tools", label: "Editor", words: "open in app command code ide" },
  terminal: { tab: "tools", label: "Terminal", words: "open in app command shell console" },
  cloneFolder: { tab: "tools", label: "Folder", hint: "Clone and create start here", words: "new repositories directory path" },
  updates: {
    tab: "tools",
    label: "Update automatically",
    hint: "Downloads new versions from GitHub and installs them when you restart",
    words: "updates version upgrade privacy merge deck",
  },
  // Which actions ask first. What can be taken back with "Undo" never asks. After "ask-" comes the `remember` name of the question.
  "ask-force": { tab: "confirmations", label: "Force pushing", words: "ask before confirm" },
  "ask-reset": { tab: "confirmations", label: "Resetting pushed commits", words: "ask before confirm" },
  "ask-rewrite": { tab: "confirmations", label: "Reordering pushed commits", words: "ask before confirm squash rebase" },
  "ask-amendPushed": { tab: "confirmations", label: "Amending a pushed commit", words: "ask before confirm" },
  "ask-checkout": { tab: "confirmations", label: "Checking out a commit", words: "ask before confirm detached" },
  "ask-hidden": { tab: "confirmations", label: "Committing files the filter hides", words: "ask before confirm hidden" },
} satisfies Record<string, About>;
type Name = keyof typeof catalog;
const names = Object.keys(catalog) as Name[];
const idOf = (name: Name) => "setting-" + name;
const about = (name: Name) => {
  const { label, hint }: About = catalog[name];
  return { id: idOf(name), label, hint };
};

const themes: Options<"theme"> = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];
const dates: Options<"dates"> = [
  ["relative", "3 hours ago"],
  ["date", "Only the day"],
  ["full", "Day and time"],
];
const switches: Options<"switching"> = [
  ["bring", "Bring them along"],
  ["stash", "Leave them in a stash"],
  ["ask", "Ask every time"],
];
const zooms: Options<"zoom"> = Array.from({ length: 15 }, (_, i) => (6 + i) / 10).map((n) => [n, Math.round(n * 100) + "%"]);
const tabs: Options<"tabSize"> = [1, 2, 3, 4, 6, 8].map((n) => [n, n === 1 ? "1 space" : n + " spaces"]);
const sizes: Options<"codeSize"> = codeSizes.map((n) => [n, n + " px"]);
const fetches: Options<"fetchEvery"> = [
  [0, "Never"],
  [5, "Every 5 minutes"],
  [10, "Every 10 minutes"],
  [30, "Every 30 minutes"],
  [60, "Every hour"],
];
const limits: Options<"summaryLimit"> = [
  [50, "Over 50 characters"],
  [72, "Over 72 characters"],
  [0, "Never"],
];

function Group({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  return (
    <section>
      {title && <h3>{title}</h3>}
      <div className="group">{children}</div>
      {note && <small>{note}</small>}
    </section>
  );
}

// The name on the left, the control on the right.
function Row({ id, label, hint, children }: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className={"setting" + useTarget(id)}>
      <label htmlFor={id}>
        {label}
        {hint && <small>{hint}</small>}
      </label>
      {children}
    </div>
  );
}

function Select<K extends Named<string | number> & Name>({ name, options }: { name: K; options: Options<K> }) {
  const value = useSettings()[name];
  const { id } = about(name);
  return (
    <Row {...about(name)}>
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

function Write({
  id,
  label,
  hint,
  wide,
  onChange,
  children,
  ...props
}: {
  id: string;
  label: string;
  hint?: string;
  wide?: boolean;
  onChange: (value: string) => void;
} & Omit<ComponentProps<"input">, "onChange">) {
  return (
    <div className={(wide ? "setting stacked" : "setting") + useTarget(id)}>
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

interface FlipProps {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}
function Flip({ id, label, hint, checked, onChange }: FlipProps) {
  return (
    <Row id={id} label={label} hint={hint}>
      <input id={id} type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </Row>
  );
}

function Switch({ name }: { name: Named<boolean> & Name }) {
  const value = useSettings()[name];
  return <Flip {...about(name)} checked={value} onChange={(on) => setSettings({ [name]: on })} />;
}

function Dates() {
  const value = useSettings().dates;
  const row = about("dates");
  return (
    <Row {...row}>
      <div id={row.id} className="modes" role="group" aria-label={row.label}>
        {dates.map(([dates, label]) => (
          <button key={dates} type="button" aria-pressed={value === dates} onClick={() => setSettings({ dates })}>
            {label}
          </button>
        ))}
      </div>
    </Row>
  );
}

// A small picture of the app in each theme.
function Themes() {
  const { theme } = useSettings();
  const { id, label } = about("theme");
  return (
    <section className={"theme" + useTarget(id)}>
      <h3>{label}</h3>
      <fieldset id={id} className="themes" aria-label={label}>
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
    </section>
  );
}

function Appearance() {
  return (
    <>
      <Themes />
      <Group title="Reading">
        <Select name="zoom" options={zooms} />
        <Dates />
        <Switch name="underline" />
        <Switch name="motion" />
        <Switch name="faces" />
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
        <Select name="codeSize" options={sizes} />
        <Write
          {...about("codeFont")}
          placeholder="Standard"
          value={codeFont}
          onChange={(codeFont) => setSettings({ codeFont })}
        />
        <Select name="tabSize" options={tabs} />
        <Switch name="colours" />
      </Group>
      <Group title="Changes">
        <Switch name="split" />
        <Switch name="quiet" />
        <Switch name="signs" />
      </Group>
    </>
  );
}

function Commits({ identity, change }: SectionProps) {
  return (
    <>
      {identity && (
        <Group title="You" note="Written into every commit you make. A repository can use others in its own settings.">
          <Write {...about("name")} value={identity.name} onChange={(name) => change({ name })} />
          <Write {...about("email")} value={identity.email} onChange={(email) => change({ email })} />
        </Group>
      )}
      <Group title="Messages">
        <Select name="summaryLimit" options={limits} />
        <Switch name="signOff" />
      </Group>
    </>
  );
}

function Branches({ identity, change }: SectionProps) {
  return (
    <>
      <Group title="Switching">
        <Select name="switching" options={switches} />
      </Group>
      <Group title="Syncing">
        <Select name="fetchEvery" options={fetches} />
      </Group>
      {identity && (
        <Group title="New repositories">
          <Write
            {...about("defaultBranch")}
            placeholder="main"
            value={identity.defaultBranch}
            onChange={(defaultBranch) => change({ defaultBranch })}
          />
        </Group>
      )}
    </>
  );
}

function AppPick({ client, name }: { client: Client; name: "editor" | "terminal" }) {
  const value = useSettings()[name];
  const [found, setFound] = useState<string[] | null>(null);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    client.git("tools").then((tools) => setFound(tools[`${name}s`]), () => setFound([]));
  }, []);
  const custom = typing || (!!found && value && !found.includes(value));
  const { id } = about(name);
  return (
    <>
      <Row {...about(name)}>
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
          placeholder={name === "terminal" ? "/Applications/Rio.app" : "/usr/local/bin/subl --add %"}
          value={found?.includes(value) ? "" : value}
          onChange={(text) => setSettings({ [name]: text })}
        />
      )}
    </>
  );
}

function Tools({ client }: SectionProps) {
  const { cloneFolder } = useSettings();
  return (
    <>
      <Group title="Open repositories in">
        <AppPick client={client} name="editor" />
        <AppPick client={client} name="terminal" />
      </Group>
      <Group title="New repositories">
        <Write
          wide
          {...about("cloneFolder")}
          placeholder="The one you used last"
          value={cloneFolder}
          onChange={(cloneFolder) => setSettings({ cloneFolder })}
        >
          {client.pickFolder && (
            <button
              type="button"
              className="plain"
              onClick={async () => {
                const folder = await client.pickFolder?.("Choose a folder for new repositories");
                if (folder) setSettings({ cloneFolder: folder });
              }}
            >
              Choose…
            </button>
          )}
        </Write>
      </Group>
      <Group title="Merge Deck">
        <Switch name="updates" />
      </Group>
    </>
  );
}

function Confirmations() {
  const { silent } = useSettings();
  return (
    <Group title="Ask before">
      {names.map((name) => {
        if (!name.startsWith("ask-")) return;
        const key = name.slice(4);
        return (
          <Flip key={key} {...about(name)} checked={!silent[key]} onChange={(on) => setSettings({ silent: { ...silent, [key]: !on } })} />
        );
      })}
    </Group>
  );
}

const sections: Record<Tab, [name: string, icon: LucideIcon, page: ComponentType<SectionProps>]> = {
  appearance: ["Appearance", Palette, Appearance],
  projects: ["Projects", FolderGit2, Projects],
  diffs: ["Diffs", FileDiff, Diffs],
  commits: ["Commits", GitCommitHorizontal, Commits],
  branches: ["Branches", GitBranch, Branches],
  tools: ["Apps and folders", AppWindow, Tools],
  confirmations: ["Confirmations", ShieldCheck, Confirmations],
};
const order = Object.keys(sections) as Tab[];
let last = order[0];

/** What the command palette lists. */
export const settingEntries = names.map((name) => {
  const { tab, label, hint, words }: About = catalog[name];
  const [page, icon] = sections[tab];
  return { name, label, page, icon, also: [page, hint, words].filter(Boolean).join(" ") };
});

interface Hit {
  tab: Tab;
  id: string;
  label: string;
  note?: string;
}

// Matches in the name itself come first, because Enter takes the first one.
function search(query: string, { projects, repos }: ViewProps["manage"], git: boolean) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits: (Hit & { rank: number })[] = [];
  const add = (hit: Hit, more: string) => {
    const label = hit.label.toLowerCase();
    const text = (label + " " + more).toLowerCase();
    if (words.every((word) => text.includes(word)))
      hits.push({ ...hit, rank: label.startsWith(words[0]) ? 0 : words.every((word) => label.includes(word)) ? 1 : 2 });
  };
  for (const name of names) {
    const setting: About = catalog[name];
    if (setting.git && !git) continue;
    add({ tab: setting.tab, id: idOf(name), label: setting.label }, [sections[setting.tab][0], setting.hint, setting.words].join(" "));
  }
  for (const p of projects) add({ tab: "projects", id: "project-" + p.id, label: p.name, note: "Project" }, "");
  for (const r of repos) add({ tab: "projects", id: "repo-" + r.id, label: r.name, note: homely(r.path) }, r.path);
  hits.sort((a, b) => a.rank - b.rank);
  const pages = new Map<Tab, Hit[]>();
  for (const hit of hits) pages.set(hit.tab, [...(pages.get(hit.tab) ?? []), hit]);
  const named = ([tab]: [Tab, Hit[]]) => Number(sections[tab][0].toLowerCase().startsWith(query.trim().toLowerCase()));
  return [...pages].sort((a, b) => named(b) - named(a));
}

// Everything applies at once. Git's own settings are written when the dialog closes.
export default function Settings({
  client,
  act,
  openMenu,
  manage,
  close,
  tab: first,
  setting,
}: Pick<ViewProps, "client" | "act" | "openMenu" | "manage" | "close"> & ViewArgs["settings"]) {
  const [tab, setTab] = useState(setting ? catalog[setting as Name].tab : ((first as Tab | undefined) ?? last));
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [over, setOver] = useState<OpenDialog | null>(null);
  const [query, setQuery] = useState("");
  // A new object for every pick, so picking the same setting again scrolls back to it.
  const [target, setTarget] = useState(setting ? { id: idOf(setting as Name), focus: true } : null);
  const [lit, setLit] = useState(false);
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    client.git("identity").then(setIdentity, () => {});
  }, []);
  useEffect(() => {
    const found = target && document.getElementById(target.id);
    if (!found) return;
    found.closest(".target")?.scrollIntoView({ block: "center" });
    setLit(true);
    const timer = setTimeout(() => setLit(false), 900);
    const control = found.matches("input, select")
      ? found
      : (found.querySelector<HTMLElement>(":checked, [aria-pressed=true]") ?? found.querySelector<HTMLElement>("button:enabled"));
    if (target.focus) control?.focus({ preventScroll: true });
    return () => clearTimeout(timer);
    // Some rows are only there once Git answered.
  }, [target, !!identity]);
  last = tab;
  const change = (changes: Partial<Identity>) => {
    setTouched(true);
    setError(null);
    setIdentity((now) => now && { ...now, ...changes });
  };
  async function finish() {
    if (busy) return;
    // What cannot be saved must not lock anybody in.
    if (!touched || !identity || error) return close();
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
  const results = query.trim() ? search(query, manage, !!identity) : null;
  const find = (text: string) => {
    setQuery(text);
    setTarget(null);
  };
  // With the keyboard the control takes the focus as well. After a click its ring would look like a mark that stays.
  const pick = (hit: Hit, focus: boolean) => {
    setTab(hit.tab);
    setTarget({ id: hit.id, focus });
  };
  const turn = (to: Tab) => {
    setTab(to);
    setTarget(null);
  };
  // The arrows walk from the search through the list below it and back.
  function keys(e: KeyboardEvent<HTMLElement>) {
    const field = nav.current!.querySelector("input")!;
    const items = [...nav.current!.querySelectorAll<HTMLElement>("[data-tab], [data-hit]")];
    const at = items.indexOf(e.target as HTMLElement);
    if (e.target === field && e.key === "Escape" && query) {
      // The first Escape only empties the search.
      e.stopPropagation();
      return find("");
    }
    if (e.target === field && e.key === "Enter") {
      if (results?.length) pick(results[0][1][0], true);
      return;
    }
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step || (at < 0 && e.target !== field)) return;
    e.preventDefault();
    if (e.target === field && step < 0) return;
    const next = at < 0 && !results ? items[order.indexOf(tab)] : at + step < 0 ? field : items[at + step];
    next?.focus();
    if (next?.dataset.tab) turn(next.dataset.tab as Tab);
  }
  const [title, , Section] = sections[tab];
  const openOver = (next: NextDialog) => setOver({ key: performance.now(), ...next });
  // Only "add", "create", "clone", "config" and "project" open from here. All of them take these props.
  const Over = (over?.name ? manage.views![over.name] : Form) as ComponentType<
    Pick<ViewProps, "client" | "perform" | "added" | "close" | "manage"> & { config?: FormConfig }
  >;
  return (
    <Frame close={finish} look="prefs" initialFocus={() => !target}>
      <nav ref={nav} onKeyDown={keys}>
        <Title className="dialog-title">Settings</Title>
        <div className="filter">
          <Search />
          <input
            aria-label="Search settings"
            placeholder="Search"
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(e) => find(e.target.value)}
          />
          {query && (
            <button
              className="icon"
              aria-label="Clear the search"
              onClick={() => {
                find("");
                nav.current!.querySelector("input")!.focus();
              }}
            >
              <X />
            </button>
          )}
        </div>
        {results ? (
          <div className="prefs-list" key="results">
            {results.map(([key, hits]) => {
              const [name, Icon] = sections[key];
              return (
                <div key={key} role="group" aria-label={name}>
                  <button
                    className="hit-page"
                    onClick={() => turn(key)}
                  >
                    <Icon />
                    {name}
                  </button>
                  {hits.map((hit) => (
                    <button key={hit.id} data-hit="" className="hit" aria-current={target?.id === hit.id || undefined} onClick={(e) => pick(hit, !e.detail)}>
                      {hit.label}
                      {hit.note && <small>{hit.note}</small>}
                    </button>
                  ))}
                </div>
              );
            })}
            {!results.length && <NoMatch text={query} />}
          </div>
        ) : (
          <div className="prefs-list" key="pages" role="tablist" aria-label="Settings" aria-orientation="vertical">
            {order.map((key) => {
              const [name, Icon] = sections[key];
              return (
                <button key={key} data-tab={key} role="tab" aria-selected={tab === key} tabIndex={tab === key ? 0 : -1} onClick={() => turn(key)}>
                  <Icon />
                  {name}
                </button>
              );
            })}
          </div>
        )}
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
      <div className="prefs-main">
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="Close settings" disabled={busy} aria-busy={busy} onClick={finish}>
            <X />
          </button>
        </header>
        <div className={"prefs-page" + (lit ? " lit" : "")} role="tabpanel" aria-label={title} key={tab}>
          <Target value={target?.id ?? null}>
            <Section {...{ client, act, openMenu, manage, openOver, identity, change }} leave={finish} />
          </Target>
        </div>
        {error && (
          <div role="alert">
            {error}
            <small>Close again to leave without saving your name, email and first branch.</small>
          </div>
        )}
      </div>
      {over && (
        <Presence value={{ over: true, closing: over.closing, gone: () => setOver((now) => (now?.key === over.key ? null : now)) }}>
          <Over
            key={over.key}
            client={client}
            config={over.config}
            perform={act.perform}
            added={manage.added}
            manage={manage}
            {...over.props}
            close={(next: Next) =>
              next && next.title ? openOver({ config: next }) : setOver((now) => (now?.key === over.key ? { ...now, closing: true } : now))
            }
          />
        </Presence>
      )}
    </Frame>
  );
}
