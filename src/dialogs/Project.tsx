import { type ComponentType, useEffect, useRef, useState } from "react";
import { CloudDownload, FolderPlus, Plus } from "lucide-react";
import Avatar from "../ui/Avatar";
import { NoMatch } from "../ui/Empty";
import { Presence } from "../ui/presence";
import { homely, nameOf, problem } from "../data/repo";
import { Frame, Text } from "./Dialog";
import type { FormConfig, Manage, Project, Repo, ViewArgs, ViewProps } from "../types";

// From this many repositories on, a search field is worth its space.
export const many = 8;

export const projectRemoval = (manage: Manage, project: Project): FormConfig => ({
  title: `Remove ${project.name}?`,
  text: "Only the project goes away. Its repositories stay in Merge Deck.",
  confirm: "Remove project",
  danger: true,
  run: async () => manage.removeProject(project),
});

type Opened = { key: number; closing?: boolean } & ({ name: "clone" } | { name: "add"; props: ViewArgs["add"] } | { name: "create"; props?: ViewArgs["create"] });

// Creates or edits a project. Repositories that Merge Deck does not know yet can be added on the way.
export default function ProjectView({
  client,
  close,
  manage,
  project,
  stay,
}: Pick<ViewProps, "client" | "close" | "manage"> & ViewArgs["project"]) {
  const { repos, projects } = manage;
  const [name, setName] = useState(project?.name ?? "");
  const [picked, setPicked] = useState(() => project?.repos.filter((id) => repos.some((r) => r.id === id)) ?? []);
  // These come first: what the project had when it was opened, and above it what was just added.
  const [top, setTop] = useState(picked);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState<Opened | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const text = query.trim().toLowerCase();
  const rank = (r: Repo) => (top.includes(r.id) ? top.indexOf(r.id) : top.length);
  const shown = repos
    .filter((r) => (r.name + "\n" + r.path).toLowerCase().includes(text))
    .sort((a, b) => rank(a) - rank(b));
  const homes = (r: Repo) => projects.filter((p) => p.id !== project?.id && p.repos.includes(r.id)).map((p) => p.name);
  const ready = !!name.trim() && picked.length > 0 && !adding;

  const toggle = (id: number) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  function take(ids: number[]) {
    setPicked((now) => [...new Set([...now, ...ids])]);
    setTop((now) => [...new Set([...ids, ...now])]);
    setQuery("");
    if (list.current) list.current.scrollTop = 0;
  }
  async function added(id: number) {
    await manage.added(id);
    take([id]);
  }
  const show = (next: { name: "clone" } | { name: "add"; props: ViewArgs["add"] } | { name: "create"; props?: ViewArgs["create"] }) => {
    setErrors([]);
    setOver({ key: performance.now(), ...next });
  };

  async function addFolders(paths: string[]) {
    if (adding || !paths.length) return;
    setAdding(true);
    setErrors([]);
    const ids: number[] = [];
    const failed: { path: string; text: string }[] = [];
    for (const path of paths) {
      try {
        const id = await client.git("addRepository", { path });
        await manage.added(id);
        ids.push(id);
      } catch (e) {
        failed.push({ path, text: problem(e).text });
      }
    }
    if (ids.length) take(ids);
    setAdding(false);
    const plain = (text: string) => text.includes("inside an existing Git");
    if (paths.length === 1 && failed.length && plain(failed[0].text))
      return show({ name: "create", props: { path: paths[0], name: nameOf(paths[0]) } });
    setErrors(failed.map(({ path, text }) => `${nameOf(path)}: ${plain(text) ? "This folder is not a Git repository." : text}`));
  }
  // The system's own dialog can pick several folders at once.
  async function choose() {
    setOver((now) => now && { ...now, closing: true });
    try {
      await addFolders((await client.pickFolders?.("Add repositories")) ?? []);
    } catch (e) {
      setErrors([problem(e).text]);
    }
  }
  const latest = useRef(addFolders);
  latest.current = addFolders;
  useEffect(() => manage.takeDrops((paths) => void latest.current(paths)), []);

  const View = over && (manage.views![over.name] as ComponentType<Pick<ViewProps, "client" | "close" | "added" | "manage">>);
  return (
    <Frame title={project ? "Edit " + project.name : "New project"} close={close} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          manage.saveProject({ ...project, name: name.trim(), repos: picked }, stay);
          close();
        }}
      >
        <Text label="Name" placeholder="My project" value={name} onChange={setName} />
        <fieldset className="choice">
          <legend>Repositories</legend>
          {repos.length > many && (
            <input
              aria-label="Find a repository"
              placeholder="Find a repository"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Enter ticks the first match instead of sending the form.
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                if (text && shown[0]) toggle(shown[0].id);
              }}
            />
          )}
          <div className="group">
            <div className={"picks" + (repos.length > many ? " many" : "")} ref={list}>
              {shown.map((r) => (
                <label key={r.id} className="pick" title={r.path}>
                  <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                  <Avatar repo={r} />
                  <span className="names">
                    <b>{r.name}</b>
                    <small className={r.missing ? "warn" : ""}>{(r.missing ? "Folder is missing · " : "") + homely(r.path)}</small>
                  </span>
                  <small className="homes">{homes(r).join(", ")}</small>
                </label>
              ))}
              {!shown.length && <NoMatch text={query} />}
            </div>
            {!client.sample && (
              <div className="pick-more" role="group" aria-label="Add repositories">
                <button type="button" className="link" disabled={adding} aria-busy={adding} onClick={() => show({ name: "add", props: { pick: choose } })}>
                  <FolderPlus />
                  {adding ? "Adding…" : "Add from this computer…"}
                </button>
                <button type="button" className="link" disabled={adding} onClick={() => show({ name: "clone" })}>
                  <CloudDownload />
                  Clone…
                </button>
                <button type="button" className="link" disabled={adding} onClick={() => show({ name: "create" })}>
                  <Plus />
                  Create…
                </button>
              </div>
            )}
          </div>
        </fieldset>
        {errors.length > 0 && (
          <div role="alert">
            <p>{errors.join("\n")}</p>
          </div>
        )}
        <div className="buttons">
          <small>
            {!picked.length
              ? "Choose at least one repository"
              : !name.trim()
                ? "Give the project a name"
                : picked.length === 1
                  ? "1 repository"
                  : picked.length + " repositories"}
          </small>
          {project && (
            <button type="button" className="plain" onClick={() => close(projectRemoval(manage, project))}>
              Remove project…
            </button>
          )}
          <button type="button" className="plain" onClick={() => close()}>
            Cancel
          </button>
          <button className="primary" disabled={!ready}>
            <span>{project ? "Save project" : "Create project"}</span>
          </button>
        </div>
      </form>
      {/* Outside of the form, because React hands its submit on to every form around it. */}
      {over && View && (
        <Presence value={{ over: true, closing: over.closing, gone: () => setOver((now) => (now?.key === over.key ? null : now)) }}>
          <View
            key={over.key}
            client={client}
            added={added}
            manage={manage}
            {...("props" in over && over.props)}
            close={() => setOver((now) => (now?.key === over.key ? { ...now, closing: true } : now))}
          />
        </Presence>
      )}
    </Frame>
  );
}
