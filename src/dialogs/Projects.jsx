import { useEffect, useState } from "react";
import { Ellipsis, Plus } from "lucide-react";
import { Art, NoMatch } from "../Empty";
import Avatar from "../Avatar";
import { nameOf, problem } from "../repo";

// From this many repositories on, a search field is worth its space.
const many = 8;
const homely = (path) => path.replace(/^(\/Users|\/home)\/[^/]+(?=\/)/, "~");

function Heading({ title, children }) {
  return (
    <div className="manage-head">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function Entry({ icon, name, note, warn, title, label, onClick, off, menu, openMenu, children }) {
  return (
    <div className="manage-row" onContextMenu={(e) => openMenu(e, menu)}>
      <button type="button" className="manage-main" title={title} aria-label={label} disabled={off} onClick={onClick}>
        {icon}
        <span className="names">
          <b>{name}</b>
          <small className={warn ? "warn" : ""}>{note}</small>
        </span>
      </button>
      {children}
      <button type="button" className="icon" aria-label={"More for " + name} onClick={(e) => openMenu(e, menu)}>
        <Ellipsis />
      </button>
    </div>
  );
}

// Every project and repository Merge Deck knows, also those that are not open right now.
// `openOver` shows a dialog on top of the settings, so they are still there afterwards.
export default function Projects({ client, act, openMenu, manage, openOver, leave }) {
  const { projects, repos, project: current } = manage;
  const { sample } = client;
  const [query, setQuery] = useState("");
  const [error, setError] = useState(null);
  useEffect(() => manage.refreshAll(), []);

  const byId = new Map(repos.map((r) => [r.id, r]));
  const members = (p) => p.repos.flatMap((id) => byId.get(id) ?? []);
  const homes = (r) => projects.filter((p) => p.repos.includes(r.id));
  const text = query.trim().toLowerCase();
  const shown = repos.filter((r) => (r.name + "\n" + r.path).toLowerCase().includes(text));
  const lost = (r) => r.missing || !!r.error;

  const attempt = async (work) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(problem(e).text);
    }
  };
  const go = (open) => {
    open();
    leave();
  };

  const edit = (project) =>
    openOver({
      config: {
        title: project ? `Edit ${project.name}` : "New project",
        fields: [
          { name: "name", label: "Name", value: project?.name, placeholder: "My project" },
          { name: "repos", type: "repos", label: "Repositories", value: project ? members(project).map((r) => r.id) : [], repos, projects, project },
        ],
        confirm: project ? "Save project" : "Create project",
        validate: (v) => !v.name.trim() || !v.repos.length,
        run: async (v) => manage.saveProject({ ...project, name: v.name.trim(), repos: v.repos }),
      },
    });
  const removeProject = (project) =>
    openOver({
      config: {
        title: `Remove ${project.name}?`,
        text: "Only the project goes away. Its repositories stay in Merge Deck.",
        confirm: "Remove project",
        danger: true,
        run: async () => manage.removeProject(project),
      },
    });

  const addFolder = () =>
    attempt(async () => {
      const path = await client.pickFolder("Add a repository");
      if (!path) return;
      try {
        await manage.added(await client.git("addRepository", { path }));
      } catch (e) {
        if (!problem(e).text.includes("inside an existing Git")) throw e;
        openOver({ name: "create", props: { path, name: nameOf(path) } });
      }
    });
  const locate = (r) =>
    attempt(async () => {
      const path = await client.pickFolder(`Where is ${r.name} now?`);
      if (path) await manage.moveTo(r.id, path);
    });
  const configure = (r, tab) => openOver({ name: "config", props: { repo: r, tab } });

  const projectMenu = (p) => [
    { text: "Open", off: p === current, run: () => go(() => manage.open(p.id)) },
    { text: "Edit…", run: () => edit(p) },
    null,
    { text: "Remove project…", danger: true, run: () => removeProject(p) },
  ];
  const repoMenu = (r) => {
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
        <Heading title="Projects">
          <button type="button" className="plain" onClick={() => edit(null)}>
            <Plus /> New project
          </button>
        </Heading>
        <div className="group">
          {projects.map((p) => (
            <Entry
              key={p.id}
              name={p.name}
              label={"Edit " + p.name}
              note={members(p).map((r) => r.name).join(", ") || "No repositories"}
              onClick={() => edit(p)}
              menu={projectMenu(p)}
              openMenu={openMenu}
            >
              <span className="meta">{members(p).length === 1 ? "1 repository" : members(p).length + " repositories"}</span>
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
        <Heading title="Repositories">
          {!sample && (
            <button
              type="button"
              className="plain"
              onClick={(e) =>
                openMenu(e, [
                  { text: "Add from this computer…", run: addFolder },
                  { text: "Clone…", run: () => openOver({ name: "clone" }) },
                  { text: "Create…", run: () => openOver({ name: "create" }) },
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
            // Enter would send the form around this page, and that closes the settings.
            onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          />
        )}
        <div className="group">
          {shown.map((r) => (
            <Entry
              key={r.id}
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
                <span className="meta">{homes(r).map((p) => p.name).join(", ")}</span>
              )}
            </Entry>
          ))}
          {!shown.length && <NoMatch text={query} />}
        </div>
      </section>
    </>
  );
}
