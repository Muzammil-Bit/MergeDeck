import { type ReactNode, useState } from "react";
import { Collapsible } from "@base-ui/react/collapsible";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronRight, Plus, SlidersHorizontal } from "lucide-react";
import Avatar from "../ui/Avatar";
import { NoMatch } from "../ui/Empty";
import { Finder, Option } from "../ui/Finder";
import { branchOf } from "../data/repo";
import { sharedBranch } from "../data/together";
import { setSettings, useSettings } from "../data/settings";
import type { SettingsTab } from "../dialogs/Settings";
import type { Manage, MenuItems, OpenMenu, Project, Repo } from "../types";

export interface ProjectMenuProps {
  projects: Project[];
  repos: Repo[];
  project: Project | undefined;
  repo: Repo;
  /** All repositories are shown together. */
  all: boolean;
  open: Manage["open"];
  /** Shows all repositories of a project together. */
  openAll: (projectId: number) => void;
  /** Without a project it creates one. */
  editProject: (project?: Project) => void;
  /** The sample cannot add repositories. */
  addFolder: (() => void) | null;
  addRepository: (how: "clone" | "create") => void;
  openMenu: OpenMenu;
  repoMenu: (repo: Repo) => MenuItems;
  openSettings: (tab?: SettingsTab) => void;
}

interface Action {
  text: string;
  /** What finds it. */
  words: string;
  run: () => void;
}

// Here it only matters whether there are changes. The list of repositories shows how many.
const Changed = ({ repos }: { repos: Repo[] }) =>
  repos.some((r) => r.status?.files.length) && (
    <span className="dot" title="Has changes">
      <span className="hidden-label">Has changes</span>
    </span>
  );

export default function ProjectMenu({
  projects,
  repos,
  project,
  repo,
  all,
  open,
  openAll,
  editProject,
  addFolder,
  addRepository,
  openMenu,
  repoMenu,
  openSettings,
  close,
}: ProjectMenuProps & { close: () => void }) {
  const [query, setQuery] = useState("");
  const { unfolded } = useSettings();
  const byId = new Map(repos.map((r) => [r.id, r]));
  const text = query.trim().toLowerCase();
  const has = (value: string) => value.toLowerCase().includes(text);
  const members = (p: Project) => p.repos.flatMap((id) => byId.get(id) ?? []);
  const grouped = new Set(projects.flatMap((p) => p.repos));
  const loose = repos.filter((r) => !grouped.has(r.id) && has(r.name));
  const isOpen = (p: Project) => unfolded[p.id] ?? p === project;
  const fold = (p: Project, on: boolean) => setSettings({ unfolded: { ...unfolded, [p.id]: on } });
  const then = (run: () => void) => () => {
    close();
    run();
  };

  const adding: Action[] = addFolder
    ? [
        { text: project ? `Add repository to ${project.name}…` : "Add repository…", words: "add repository from this computer folder", run: addFolder },
        { text: "Clone repository…", words: "clone repository", run: () => addRepository("clone") },
        { text: "Create repository…", words: "create new repository", run: () => addRepository("create") },
      ]
    : [];
  const newProject: Action = { text: "New project…", words: "new project create add", run: () => editProject() };
  const manage: Action = { text: "Manage projects and repositories…", words: "manage projects and repositories", run: () => openSettings("projects") };
  const actions = [
    ...adding,
    newProject,
    ...(project ? [{ text: `Edit ${project.name}…`, words: "edit project", run: () => editProject(project) }] : []),
    manage,
    { text: "Settings…", words: "settings preferences", run: () => openSettings() },
  ];
  const typed = text.split(/\s+/);
  const found = text ? actions.filter(({ words }) => typed.every((part) => words.split(" ").some((word) => word.startsWith(part)))) : [];

  // Folded, the project stands for the repository that is open inside of it.
  const projectRow = (p: Project, folded: boolean, children?: ReactNode) => (
    <Option
      name={p.name}
      note={folded && (members(p).length === 1 ? "1 repository" : members(p).length + " repositories")}
      current={p === project && (all || folded)}
      onClick={then(() => openAll(p.id))}
    >
      {folded && <Changed repos={members(p)} />}
      {p === project && (all || folded) && <Check />}
      {children}
    </Option>
  );
  const repoRow = (r: Repo, p?: Project) => {
    // Only a branch that differs from the others says something.
    const branch = p && sharedBranch(members(p))?.name === branchOf(r) ? "" : branchOf(r);
    const current = p === project && !all && r === repo;
    return (
      <div key={(p?.id ?? "") + ":" + r.id} onContextMenu={(e) => openMenu(e, repoMenu(r))}>
        <Option
          icon={<Avatar repo={r} />}
          name={r.name}
          note={[p && text && p.name, branch].filter(Boolean).join(" · ")}
          current={current}
          onClick={then(() => open(p?.id ?? null, r.id))}
        >
          <Changed repos={[r]} />
          {current && <Check />}
        </Option>
      </div>
    );
  };
  const editMenu = (p: Project): MenuItems => [{ text: `Edit ${p.name}…`, run: then(() => editProject(p)) }];

  // While searching, the list is flat, so Enter takes what was typed and not the project around it.
  const matches = text
    ? [
        ...projects.filter((p) => has(p.name)).map((p) => (
          <div key={p.id} onContextMenu={(e) => openMenu(e, editMenu(p))}>
            {projectRow(p, true)}
          </div>
        )),
        ...projects.flatMap((p) => members(p).filter((r) => has(r.name)).map((r) => repoRow(r, p))),
        ...loose.map((r) => repoRow(r)),
      ]
    : [];
  return (
    <>
      <Finder label="Find a repository or an action" query={query} setQuery={setQuery}>
        {text ? (
          <div key="found" className="swap-in">
            {matches}
            {found.length > 0 && <h3>Actions</h3>}
            {found.map((action) => (
              <Option key={action.words} name={action.text} onClick={then(action.run)} />
            ))}
            {!matches.length && !found.length && <NoMatch text={query} />}
          </div>
        ) : (
          <div key="all" className="swap-in">
            {projects.map((p) => {
              const shown = isOpen(p);
              return (
                <Collapsible.Root key={p.id} open={shown} onOpenChange={(on) => fold(p, on)}>
                  <div
                    className="line-option"
                    onContextMenu={(e) => openMenu(e, editMenu(p))}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowRight") fold(p, true);
                      else if (e.key === "ArrowLeft") fold(p, false);
                    }}
                  >
                    <Collapsible.Trigger className="unfold" aria-label={"Repositories in " + p.name}>
                      <ChevronRight />
                    </Collapsible.Trigger>
                    {projectRow(p, !shown, <span className="open-all">Open all</span>)}
                  </div>
                  <Collapsible.Panel className="members">{members(p).map((r) => repoRow(r, p))}</Collapsible.Panel>
                </Collapsible.Root>
              );
            })}
            {loose.length > 0 && <h3>{projects.length ? "Not in a project" : "Repositories"}</h3>}
            {loose.map((r) => repoRow(r))}
            {!projects.length && !loose.length && <NoMatch text="" />}
          </div>
        )}
      </Finder>
      <hr />
      <div className="menu-foot">
        <Menu.Root>
          <Menu.Trigger className="option">
            <Plus />
            Add
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner align="start" sideOffset={4} collisionPadding={8} className="positioner">
              <Menu.Popup className="popup menu floating">
                {adding.map((action) => (
                  <Menu.Item key={action.words} className="option" onClick={then(action.run)}>
                    {action.text}
                  </Menu.Item>
                ))}
                {adding.length > 0 && <hr />}
                <Menu.Item className="option" onClick={then(newProject.run)}>
                  {newProject.text}
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <button className="option" title={manage.text} onClick={then(manage.run)}>
          <SlidersHorizontal />
          Manage
        </button>
      </div>
    </>
  );
}
