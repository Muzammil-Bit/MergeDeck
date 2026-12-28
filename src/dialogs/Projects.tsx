import { type ReactNode, useContext, useEffect, useState } from "react";
import { Ellipsis, Plus } from "lucide-react";
import { Art, NoMatch } from "../ui/Empty";
import Avatar from "../ui/Avatar";
import { homely, problem } from "../data/repo";
import { many, projectRemoval } from "./Project";
import type { ConfigTab } from "./Config";
import { Target, useTarget } from "./target";
import type { MenuItems, NextOver, OpenMenu, Project, Repo, ViewProps } from "../types";

function Heading({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  return (
    <div id={id} className={"manage-head" + useTarget(id)}>
      <h3>{title}</h3>
      {count > 0 && <span className="meta">{count}</span>}
      <span className="grow" />
      {children}
    </div>
  );
}

function Entry({
  id,
  icon,
  name,
  note,
  warn,
  title,
  label,
  onClick,
  off,
  menu,
  openMenu,
  children,
}: {
  id: string;
  icon?: ReactNode;
  name: string;
  note?: string;
  warn?: boolean;
  title?: string;
  label: string;
  onClick: () => void;
  off?: boolean;
  menu: MenuItems;
  openMenu: OpenMenu;
  children: ReactNode;
}) {
  return (
    <div id={id} className={"manage-row" + useTarget(id)} onContextMenu={(e) => openMenu(e, menu)}>
      <button type="button" className="manage-main" title={title} aria-label={label} disabled={off} onClick={onClick}>
        {icon}
        <span className="names">
          <b>{name}</b>
          {note && <small className={warn ? "warn" : ""}>{note}</small>}
        </span>
      </button>
      {children}
      <button type="button" className="icon" aria-label={"More for " + name} onClick={(e) => openMenu(e, menu)}>
        <Ellipsis />
      </button>
    </div>
  );
}

/** How many avatars a project shows before it only counts the rest. */
const piled = 5;

// Every project and repository Merge Deck knows, also those that are not open right now.
// `openOver` shows a dialog on top of the settings, so they are still there afterwards.
export default function Projects({
  client,
  act,
  openMenu,
  manage,
  openOver,
  leave,
}: Pick<ViewProps, "client" | "act" | "openMenu" | "manage"> & { openOver: (next: NextOver) => void; leave: () => void }) {
  const { projects, repos, project: current } = manage;
  const { sample } = client;
  const target = useContext(Target);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => manage.refreshAll(), []);

  const byId = new Map(repos.map((r) => [r.id, r]));
  const members = (p: Project) => p.repos.flatMap((id) => byId.get(id) ?? []);
  const homes = (r: Repo) => projects.filter((p) => p.repos.includes(r.id));
  // With everything in one project, its name on every row says nothing.
  const sorted = projects.length > 1 || repos.some((r) => !homes(r).length);
  const text = query.trim().toLowerCase();
  // What was picked in the search of the settings shows even when this list hides it.
  const shown = repos.filter((r) => target === "repo-" + r.id || (r.name + "\n" + r.path).toLowerCase().includes(text));
  const lost = (r: Repo) => r.missing || !!r.error;

  const attempt = async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(problem(e).text);
    }
  };
  const go = (open: () => void) => {
    open();
    leave();
  };

  const edit = (project?: Project) => openOver({ name: "project", props: { project, stay: true } });

  const locate = (r: Repo) =>
    attempt(async () => {
      const path = await client.pickFolder?.(`Where is ${r.name} now?`);
      if (path) await manage.moveTo(r.id, path);
    });
  const configure = (r: Repo, tab?: ConfigTab) => openOver({ name: "config", props: { repo: r, tab } });

  const projectMenu = (p: Project): MenuItems => [
    { text: "Open", off: p === current, run: () => go(() => manage.open(p.id)) },
    { text: "Edit…", run: () => edit(p) },
    null,
    { text: "Remove project…", danger: true, run: () => openOver({ config: projectRemoval(manage, p) }) },
  ];
  const repoMenu = (r: Repo): MenuItems => {
    return [
      { text: "Open", run: () => go(() => manage.openRepo(r.id)) },
      { text: "Show in folder", off: sample || r.missing, run: () => act.reveal(r) },
      { text: "Copy path", run: () => act.copy(r.path, "the path") },
      null,
      { text: "Rename in Merge Deck…", off: sample, run: () => openOver({ config: manage.renaming(r) }) },
      { text: "Change avatar…", off: sample || !r.status, run: () => configure(r, "avatar") },
      { text: "Repository settings…", off: sample || !r.status, run: () => configure(r) },
      lost(r) && { text: "Locate folder…", off: sample, run: () => locate(r) },
      null,
      { text: "Remove repository…", off: sample, danger: true, run: () => openOver({ config: manage.removal(r) }) },
    ];
  };

  return (
    <>
      {error && <div role="alert">{error}</div>}
      <section>
        <Heading id="setting-projects" title="Projects" count={projects.length}>
          <button type="button" className="plain" onClick={() => edit()}>
            <Plus /> New project
          </button>
        </Heading>
        <div className="group framed">
          {projects.map((p) => (
            <Entry
              key={p.id}
              id={"project-" + p.id}
              name={p.name}
              label={"Edit " + p.name}
              title={members(p).map((r) => r.name).join("\n")}
              note={members(p).length ? undefined : "No repositories"}
              onClick={() => edit(p)}
              menu={projectMenu(p)}
              openMenu={openMenu}
            >
              <span className="pile" aria-hidden="true">
                {members(p).slice(0, piled).map((r) => (
                  <Avatar key={r.id} repo={r} />
                ))}
                {members(p).length > piled && <small>+{members(p).length - piled}</small>}
              </span>
            </Entry>
          ))}
          {!projects.length && (
            <div className="no-match">
              <Art name="even" />
              <p>A project opens several repositories side by side.</p>
            </div>
          )}
        </div>
      </section>
      <section>
        <Heading id="setting-repositories" title="Repositories" count={repos.length}>
          {!sample && (
            <button
              type="button"
              className="plain"
              onClick={(e) =>
                openMenu(e, [
                  { text: "Add from this computer…", run: () => openOver({ name: "add", props: {} }) },
                  { text: "Clone…", run: () => openOver({ name: "clone", props: {} }) },
                  { text: "Create…", run: () => openOver({ name: "create", props: {} }) },
                ])
              }
            >
              <Plus /> Add repository
            </button>
          )}
        </Heading>
        {repos.length > many && (
          <input
            className="manage-find"
            aria-label="Find a repository"
            placeholder="Find a repository"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        <div className="group framed">
          {shown.map((r) => (
            <Entry
              key={r.id}
              id={"repo-" + r.id}
              icon={<Avatar repo={r} />}
              name={r.name}
              label={"Settings of " + r.name}
              title={r.path}
              warn={lost(r)}
              note={(r.missing ? "Folder is missing · " : r.error ? "Cannot be read · " : "") + homely(r.path)}
              off={sample || !r.status}
              onClick={() => configure(r)}
              menu={repoMenu(r)}
              openMenu={openMenu}
            >
              {lost(r) && !sample ? (
                <button type="button" className="link" onClick={() => locate(r)}>
                  Locate…
                </button>
              ) : (
                sorted && homes(r).length > 0 && <span className="home">{homes(r).map((p) => p.name).join(", ")}</span>
              )}
            </Entry>
          ))}
          {!shown.length && <NoMatch text={query} />}
        </div>
      </section>
    </>
  );
}
