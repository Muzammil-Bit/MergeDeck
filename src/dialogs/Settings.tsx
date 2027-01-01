import { type ComponentProps, type ComponentType, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { type LucideIcon, AppWindow, GitBranch, GitCommitHorizontal, FileDiff, FolderGit2, Palette, Search, ShieldCheck, X } from "lucide-react";
import { Form, Frame, Title } from "./Dialog";
import Projects from "./Projects";
import { useSaving } from "./saving";
import Shown from "./Shown";
import { Target, useTarget } from "./target";
import { icons } from "../app/icons";
import { keysOf } from "../data/keys";
import { NoMatch } from "../ui/Empty";
import { Presence } from "../ui/presence";
import Picker from "../ui/Select";
import { findFonts, fontFamily, foundFonts, standardFont } from "../data/fonts";
import { homely, problem } from "../data/repo";
import { type Settings as Values, codeSizes, resetSettings, setSettings, useSettings } from "../data/settings";
import { version } from "../../src-tauri/tauri.conf.json";
import type { Identity } from "../data/api";
import type { Client, Next, NextOver, OpenDialog, OverName, ViewArgs, ViewProps } from "../types";

/** The names of all settings with this type of value. */
type Named<T> = { [K in keyof Values]: Values[K] extends T ? K : never }[keyof Values];
type Options<K extends keyof Values> = [value: Values[K], label: string][];

interface SectionProps extends Pick<ViewProps, "client" | "act" | "openMenu" | "manage" | "updates"> {
  openOver: (next: NextOver) => void;
  leave: () => void;
  /** Git's own settings are not written yet while the dialog is open. */
  save: () => Promise<void>;
  /** Missing until Git answered. */
  identity: Identity | null;
  change: (changes: Partial<Identity>) => void;
}

export type SettingsTab = "appearance" | "projects" | "diffs" | "commits" | "branches" | "tools" | "confirmations";
interface About {
  tab: SettingsTab;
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
    hint: "Sends the emails of commit authors to GitHub, for repositories there",
    words: "avatars faces privacy",
  },
  projects: { tab: "projects", label: "Projects", words: "new create edit remove group" },
  repositories: { tab: "projects", label: "Repositories", words: "add clone create locate rename remove folder" },
  codeSize: { tab: "diffs", label: "Size", words: "code text font bigger smaller px" },
  codeFont: { tab: "diffs", label: "Font", words: "code typeface monospace fixed-width" },
  tabSize: { tab: "diffs", label: "Tab size", words: "spaces indent width" },
  colours: { tab: "diffs", label: "Colour the code", words: "color syntax highlighting" },
  split: { tab: "diffs", label: "Side by side", words: "split columns" },
  quiet: { tab: "diffs", label: "Hide whitespace changes", hint: "Turns off choosing single lines", words: "spaces ignore" },
  signs: { tab: "diffs", label: "Show + and −", words: "plus minus - signs color" },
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
    words: "fetch automatic sync syncing remote minutes",
  },
  defaultBranch: { tab: "branches", label: "First branch", words: "new repositories default main master init", git: true },
  editor: { tab: "tools", label: "Editor", words: "open in app command code ide" },
  terminal: { tab: "tools", label: "Terminal", words: "open in app command shell console" },
  cloneFolder: { tab: "tools", label: "Folder", hint: "Clone and create start here", words: "new repositories directory path" },
  version: { tab: "tools", label: `Merge Deck ${version}`, words: "updates check version upgrade release notes what's new about" },
  updates: {
    tab: "tools",
    label: "Update automatically",
    hint: "From GitHub, when you restart",
    words: "updates version upgrade privacy merge deck",
  },
  // Which actions ask first. After "ask-" comes the `remember` name of the question.
  "ask-discard": { tab: "confirmations", label: "Discarding changes", words: "ask before confirm delete trash" },
  "ask-dropStash": { tab: "confirmations", label: "Discarding a stash", words: "ask before confirm delete" },
  "ask-undoCommit": { tab: "confirmations", label: "Undoing a commit with other changes", words: "ask before confirm" },
  "ask-force": { tab: "confirmations", label: "Force pushing", words: "ask before confirm" },
  "ask-reset": { tab: "confirmations", label: "Resetting with changes or pushed commits", words: "ask before confirm" },
  "ask-rewrite": { tab: "confirmations", label: "Reordering pushed commits", words: "ask before confirm squash rebase" },
  "ask-amendPushed": { tab: "confirmations", label: "Amending a pushed commit", words: "ask before confirm" },
  "ask-checkout": { tab: "confirmations", label: "Checking out a commit", words: "ask before confirm detached" },
  "ask-hidden": { tab: "confirmations", label: "Committing files the filter hides", words: "ask before confirm hidden" },
} satisfies Record<string, About>;
export type SettingName = keyof typeof catalog;
const names = keysOf(catalog);
const idOf = (name: SettingName) => "setting-" + name;
const about = (name: SettingName) => {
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

// The name on the left, the control on the right. `picks` says that the control is a `Select`.
function Row({ id, label, hint, picks, children }: { id: string; label: string; hint?: ReactNode; picks?: boolean; children: ReactNode }) {
  return (
    <div className={"setting" + useTarget(id)}>
      <label id={id + "-label"} htmlFor={picks ? undefined : id}>
        {label}
        {hint && <small>{hint}</small>}
      </label>
      {children}
    </div>
  );
}

function Select<K extends Named<string | number> & SettingName>({ name, options }: { name: K; options: Options<K> }) {
  const value = useSettings()[name];
  const { id } = about(name);
  return (
    <Row {...about(name)} picks>
      <Picker<string | number>
        id={id}
        align="end"
        value={value}
        options={options.map(([value, label]) => ({ value, label }))}
        onChange={(value) => setSettings({ [name]: value })}
      />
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

function Switch({ name }: { name: Named<boolean> & SettingName }) {
  const value = useSettings()[name];
  return <Flip {...about(name)} checked={value} onChange={(on) => setSettings({ [name]: on })} />;
}

function Dates() {
  const value = useSettings().dates;
  const row = about("dates");
  return (
    <Row {...row}>
      <div
        id={row.id}
        className="modes sliding"
        role="group"
        aria-label={row.label}
        style={{ "--count": dates.length, "--at": dates.findIndex(([date]) => date === value) }}
      >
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

function Fonts() {
  const { codeFont } = useSettings();
  const [found, setFound] = useState(foundFonts);
  useEffect(() => void findFonts().then(setFound), []);
  const row = about("codeFont");
  // Earlier versions took any name, and a font can be removed while it is chosen.
  const fonts = codeFont && !found.includes(codeFont) ? [codeFont, ...found] : found;
  return (
    <Row {...row} picks>
      <Picker
        id={row.id}
        align="end"
        value={codeFont}
        options={[
          { value: "", label: standardFont, font: "var(--mono)" },
          ...fonts.map((font) => ({ value: font, label: font, font: fontFamily(font) + ", var(--mono)" })),
        ]}
        onChange={(codeFont) => setSettings({ codeFont })}
      />
    </Row>
  );
}

function Diffs() {
  const { colours, signs, tabSize } = useSettings();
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
        <Fonts />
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
      <Row {...about(name)} picks>
        <Picker
          id={id}
          align="end"
          value={custom ? "custom" : value}
          options={[
            { value: "", label: found?.length ? `Automatic (${found[0]})` : "Automatic" },
            ...(found ?? []).map((app) => ({ value: app, label: app })),
            { value: "custom", label: "Another app…" },
          ]}
          onChange={(app) => {
            setTyping(app === "custom");
            if (app !== "custom") setSettings({ [name]: app });
          }}
        />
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

function Version({ client, updates, openOver, save }: SectionProps) {
  const { newVersion, restarting, findUpdate, restartWith } = updates;
  const [looking, setLooking] = useState(false);
  const [latest, setLatest] = useState(false);
  const [error, setError] = useState("");
  const row = about("version");
  const attempt = (work: Promise<unknown>) => work.catch((e) => setError(problem(e).text));
  const look = async () => {
    setLooking(true);
    setLatest(false);
    setError("");
    await attempt(findUpdate().then((found) => setLatest(!found)));
    setLooking(false);
  };
  const restart = () => {
    setError("");
    void attempt(restartWith((config) => openOver({ config }), save));
  };
  const page = `https://github.com/Muzammil-Bit/MergeDeck/releases/tag/v${newVersion ?? version}`;
  const text = looking ? "Looking for updates…" : error || (newVersion ? `${newVersion} is ready` : latest && "Up to date");
  return (
    <Row {...row} picks hint={<span role="status">{text}</span>}>
      {!client.sample && (
        <div id={row.id} className="with-buttons">
          <button type="button" className="plain" onClick={() => void attempt(client.git("browse", { url: page }))}>
            What’s new
          </button>
          {newVersion ? (
            <button type="button" className="plain" disabled={restarting} onClick={restart}>
              {restarting ? "Restarting…" : "Restart to update"}
            </button>
          ) : (
            <button type="button" className="plain" disabled={looking} onClick={look}>
              Check for updates
            </button>
          )}
        </div>
      )}
    </Row>
  );
}

function Tools(props: SectionProps) {
  const { client } = props;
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
      <Group title="Updates">
        <Version {...props} />
        <Switch name="updates" />
      </Group>
    </>
  );
}

const askIcons = {
  "ask-discard": icons.discardAll,
  "ask-dropStash": icons.stashAll,
  "ask-undoCommit": icons.undoCommit,
  "ask-force": icons.force,
  "ask-reset": icons.undoCommit,
  "ask-rewrite": icons.rebase,
  "ask-amendPushed": icons.amend,
  "ask-checkout": icons.commit,
  "ask-hidden": icons.filter,
};

function AskKey({ name }: { name: keyof typeof askIcons }) {
  const { silent } = useSettings();
  const { id, label } = about(name);
  const Icon = askIcons[name];
  const key = name.slice(4);
  return (
    <label className={"keycap" + useTarget(id)}>
      <Icon />
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="switch"
        checked={!silent[key]}
        onChange={(e) => setSettings({ silent: { ...silent, [key]: !e.target.checked } })}
      />
      <b>{label}</b>
    </label>
  );
}

function Confirmations() {
  return (
    <section>
      <h3 id="ask-before">Ask before</h3>
      <div className="ask-keys" role="group" aria-labelledby="ask-before">
        {keysOf(askIcons).map((name) => (
          <AskKey key={name} name={name} />
        ))}
      </div>
    </section>
  );
}

const sections: Record<SettingsTab, [name: string, icon: LucideIcon, page: ComponentType<SectionProps>]> = {
  appearance: ["Appearance", Palette, Appearance],
  projects: ["Projects", FolderGit2, Projects],
  diffs: ["Diffs", FileDiff, Diffs],
  commits: ["Commits", GitCommitHorizontal, Commits],
  branches: ["Branches", GitBranch, Branches],
  tools: ["Apps and folders", AppWindow, Tools],
  confirmations: ["Confirmations", ShieldCheck, Confirmations],
};
const order = keysOf(sections);
let last = order[0];

/** What the command palette lists. */
export const settingEntries = names.map((name) => {
  const { tab, label, hint, words }: About = catalog[name];
  const [page, icon] = sections[tab];
  return { name, label, page, icon, also: [page, hint, words].filter(Boolean).join(" ") };
});

interface Hit {
  tab: SettingsTab;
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
  const pages = new Map<SettingsTab, Hit[]>();
  for (const hit of hits) pages.set(hit.tab, [...(pages.get(hit.tab) ?? []), hit]);
  const named = ([tab]: [SettingsTab, Hit[]]) => Number(sections[tab][0].toLowerCase().startsWith(query.trim().toLowerCase()));
  return [...pages].sort((a, b) => named(b) - named(a));
}

// Everything applies at once. Git's own settings are written when the dialog closes.
export default function Settings({
  client,
  act,
  openMenu,
  manage,
  updates,
  close,
  tab: first,
  setting,
}: Pick<ViewProps, "client" | "act" | "openMenu" | "manage" | "updates" | "close"> & ViewArgs["settings"]) {
  const [tab, setTab] = useState(setting ? catalog[setting].tab : (first ?? last));
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [touched, setTouched] = useState(false);
  const [asking, setAsking] = useState(false);
  const [over, setOver] = useState<OpenDialog<OverName> | null>(null);
  const [query, setQuery] = useState("");
  // A new object for every pick, so picking the same setting again scrolls back to it.
  const [target, setTarget] = useState(setting ? { id: idOf(setting), focus: true } : null);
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
    const control = found.matches("input, .select")
      ? found
      : (found.querySelector<HTMLElement>(":checked, [aria-pressed=true]") ?? found.querySelector<HTMLElement>("button:enabled"));
    if (target.focus) control?.focus({ preventScroll: true });
    return () => clearTimeout(timer);
    // Some rows are only there once Git answered.
  }, [target, !!identity]);
  last = tab;
  const change = (changes: Partial<Identity>) => {
    setTouched(true);
    clear();
    setIdentity((now) => now && { ...now, ...changes });
  };
  const save = async () => {
    if (!touched || !identity) return;
    await client.git("saveIdentity", {
      identity: {
        ...identity,
        name: identity.name.trim(),
        email: identity.email.trim(),
        defaultBranch: identity.defaultBranch.trim(),
      },
    });
  };
  const { busy, error, clear, submit } = useSaving(save, close);
  function finish() {
    if (busy) return;
    // What cannot be saved must not lock anybody in.
    if (!touched || !identity || error) return close();
    void submit();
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
  const turn = (to: SettingsTab) => {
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
    const page = order.find((tab) => tab === next?.dataset.tab);
    if (page) turn(page);
  }
  const [title, , Section] = sections[tab];
  const openOver = (next: NextOver) => setOver((now) => ({ key: performance.now(), swap: !!now, ...next }));
  const closeOver = (next: Next) =>
    next && next.title ? openOver({ config: next }) : setOver((now) => (now?.key === over?.key ? now && { ...now, closing: true } : now));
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
          <div className="prefs-list" key="pages" role="tablist" aria-label="Settings" aria-orientation="vertical" style={{ "--at": order.indexOf(tab) }}>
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
            <button className="plain" onClick={() => (resetSettings(), setAsking(false))}>
              Restore
            </button>
            <button className="plain" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button className="plain" onClick={() => setAsking(true)}>
            Restore defaults…
          </button>
        )}
      </nav>
      <div className="prefs-main">
        <header>
          {/* That page has a heading for each of its lists. */}
          <h2 className={tab === "projects" ? "hidden-label" : undefined}>{title}</h2>
          <button className="icon" aria-label="Close settings" disabled={busy} aria-busy={busy} onClick={finish}>
            <X />
          </button>
        </header>
        <div className={"prefs-page" + (lit ? " lit" : "")} role="tabpanel" aria-label={title} key={tab}>
          <Target value={target?.id ?? null}>
            <Section {...{ client, act, openMenu, manage, updates, openOver, save, identity, change }} leave={finish} />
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
        <Presence value={{ over: true, closing: over.closing, swap: over.swap, gone: () => setOver((now) => (now?.key === over.key ? null : now)) }}>
          {over.config ? (
            <Form key={over.key} config={over.config} client={client} close={closeOver} />
          ) : (
            manage.dialogs && (
              <Shown key={over.key} views={manage.dialogs.views} view={over} given={{ client, act, manage, added: manage.added, close: closeOver }} />
            )
          )}
        </Presence>
      )}
    </Frame>
  );
}
