import { Fragment, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown, CloudUpload, Settings, ArrowDown, ArrowUp, RefreshCw } from "lucide-react";
import Avatar from "./Avatar";
import BranchMenu from "./BranchMenu";
import { Dnd } from "./dnd";
import { Finder, Option } from "./Finder";
import { deafWhen } from "./dialogs/presence";
import { branchOf, plural, tracking } from "./repo";
import { showDate } from "./settings";

function Segment({ className, icon, label, value, title, open, setOpen, children }) {
  // A closing menu stays mounted for a moment. Reopening it then must not bring back its old state.
  const [wasOpen, setWasOpen] = useState(open);
  const [opening, setOpening] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening(opening + 1);
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={"segment " + className} title={title}>
        {icon}
        <span className="names">
          <small>{label}</small>
          <b>{value}</b>
        </span>
        <ChevronDown />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={0} collisionPadding={0} className="positioner">
          <Popover.Popup className="popup" aria-label={label} {...deafWhen(!open)}>
            <Fragment key={opening}>{children}</Fragment>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function ProjectForm({ project, projects, repos, save, remove }) {
  const [name, setName] = useState(project?.name ?? "");
  const [picked, setPicked] = useState(project?.repos ?? []);
  const ready = name.trim() && picked.length;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) save({ ...project, name: name.trim(), repos: picked });
      }}
    >
      <input
        autoFocus
        aria-label="Project name"
        placeholder="Project name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <h3>Repositories</h3>
      <div className="options">
        {repos.map((repo) => (
          <label key={repo.id} className="pick" title={repo.path}>
            <input
              type="checkbox"
              checked={picked.includes(repo.id)}
              onChange={(e) =>
                setPicked(
                  e.target.checked
                    ? [...picked, repo.id]
                    : picked.filter((id) => id !== repo.id),
                )
              }
            />
            <Avatar repo={repo} size={20} />
            <span>{repo.name}</span>
            <small>
              {projects
                .filter((p) => p.id !== project?.id && p.repos.includes(repo.id))
                .map((p) => p.name)
                .join(", ")}
            </small>
          </label>
        ))}
      </div>
      <button className="primary" disabled={!ready}>
        <span>{project ? "Save project" : "Create project"}</span>
      </button>
      {project && (
        <button type="button" className="quiet" onClick={remove}>
          Remove project, keep its repositories
        </button>
      )}
    </form>
  );
}

// Here it only matters whether there are changes. The list of repositories shows how many.
const Changed = ({ repos }) =>
  repos.some((r) => r.status?.files.length) && (
    <span className="dot" title="Has changes">
      <span className="hidden-label">Has changes</span>
    </span>
  );

function ProjectMenu({
  projects,
  repos,
  project,
  repo,
  open,
  saveProject,
  removeProject,
  addFolder,
  addRepository,
  openMenu,
  repoMenu,
  close,
}) {
  const [query, setQuery] = useState("");
  const [form, setForm] = useState(null);
  const byId = new Map(repos.map((r) => [r.id, r]));
  if (form)
    return (
      <ProjectForm
        project={form.project}
        projects={projects}
        repos={repos}
        save={(value) => {
          saveProject(value);
          close();
        }}
        remove={() => {
          removeProject(form.project);
          close();
        }}
      />
    );
  const text = query.trim().toLowerCase();
  const has = (value) => value.toLowerCase().includes(text);
  const members = (p) => p.repos.flatMap((id) => byId.get(id) ?? []);
  const grouped = new Set(projects.flatMap((p) => p.repos));
  const matches = projects.filter(
    (p) => has(p.name) || members(p).some((r) => has(r.name)),
  );
  const loose = repos.filter((r) => !grouped.has(r.id) && has(r.name));
  const go = (projectId, id) => () => {
    open(projectId, id);
    close();
  };
  return (
    <>
      <Finder
        label="Find a project or repository"
        query={query}
        setQuery={setQuery}
      >
        {matches.length > 0 && <h3>Projects</h3>}
        {matches.map((p) => [
          <Option
            key={p.id}
            name={p.name}
            note={members(p)
              .map((r) => r.name)
              .join(", ")}
            current={p === project}
            onClick={go(p.id)}
          >
            <Changed repos={members(p)} />
          </Option>,
          text &&
            members(p)
              .filter((r) => has(r.name))
              .map((r) => (
                <Option
                  key={p.id + ":" + r.id}
                  icon={<Avatar repo={r} />}
                  name={r.name}
                  note={p.name + " · " + branchOf(r)}
                  onClick={go(p.id, r.id)}
                >
                  <Changed repos={[r]} />
                </Option>
              )),
        ])}
        {loose.length > 0 && (
          <h3>{projects.length ? "Not in a project" : "Repositories"}</h3>
        )}
        {loose.map((r) => (
          <div key={r.id} onContextMenu={(e) => openMenu(e, repoMenu(r))}>
            <Option
              icon={<Avatar repo={r} />}
              name={r.name}
              note={branchOf(r)}
              current={!project && r === repo}
              onClick={go(null, r.id)}
            >
              <Changed repos={[r]} />
            </Option>
          </div>
        ))}
        {!matches.length && !loose.length && <p>Nothing found</p>}
      </Finder>
      <hr />
      {project && (
        <Option
          name={`Edit ${project.name}…`}
          onClick={() => setForm({ project })}
        />
      )}
      <Option name="New project…" onClick={() => setForm({})} />
      {addFolder && (
        <>
          <Option
            name={project ? `Add repository to ${project.name}…` : "Add repository…"}
            onClick={() => {
              close();
              addFolder();
            }}
          />
          <Option
            name="Clone repository…"
            onClick={() => {
              close();
              addRepository("clone");
            }}
          />
          <Option
            name="Create repository…"
            onClick={() => {
              close();
              addRepository("create");
            }}
          />
        </>
      )}
    </>
  );
}

const working = {
  fetch: "Fetching…",
  pull: "Pulling…",
  push: "Pushing…",
  publish: "Publishing…",
  merge: "Pulling…",
  rebase: "Pulling…",
  force: "Force pushing…",
};

function Sync({ repo, group, act, setRemote }) {
  const { sync } = act;
  const t = tracking(repo);
  const reachable = group.filter((r) => tracking(r).remote);
  const busy = repo.syncing;
  const fetchAll = () => sync(reachable, "fetch");
  const counts = [
    t.ahead > 0 && plural(t.ahead, "commit") + " to push",
    t.behind > 0 && plural(t.behind, "commit") + " to pull",
  ].filter(Boolean);
  let main;
  if (busy)
    main = { icon: RefreshCw, label: working[busy], note: repo.progress || repo.name };
  else if (t.behind && t.ahead)
    main = { icon: ArrowDown, label: "Pull " + t.remote, run: () => act.integrate(repo) };
  else if (t.behind)
    main = { icon: ArrowDown, label: "Pull " + t.remote, action: "pull" };
  else if (t.ahead)
    main = { icon: ArrowUp, label: "Push " + t.remote, action: "push" };
  else if (t.canSync && !t.published)
    main = {
      icon: CloudUpload,
      label: "Publish branch",
      note: `Not on ${t.remote} yet`,
      action: "publish",
    };
  else if (reachable.length)
    main = {
      icon: RefreshCw,
      label:
        reachable.length > 1
          ? `Fetch all ${reachable.length} repositories`
          : "Fetch " + tracking(reachable[0]).remote,
      note: repo.status?.fetched ? "Fetched " + showDate(repo.status.fetched) : "Never fetched",
      run: fetchAll,
    };
  else
    main = {
      icon: RefreshCw,
      label: repo.status ? "No remote" : "Fetch",
      note: repo.status ? "Nothing to sync with" : " ",
    };
  const Icon = main.icon;
  const only = [repo];
  return (
    <div className="sync">
      <button
        className="segment"
        disabled={!main.action && !main.run}
        aria-busy={!!busy}
        title={main.action && t.target}
        onClick={main.run ?? (() => sync(only, main.action))}
      >
        <Icon className={busy ? "spin" : ""} />
        <span className="names">
          <b>{main.label}</b>
          <small>{main.note ?? counts.join(", ")}</small>
        </span>
      </button>
      <Menu.Root>
        <Menu.Trigger
          className="segment more"
          aria-label="More sync options"
          disabled={!reachable.length || !!busy}
          aria-busy={!!busy}
        >
          <ChevronDown />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner align="end" sideOffset={0} collisionPadding={0} className="positioner">
            <Menu.Popup className="popup menu">
              {reachable.length > 1 && (
                <Menu.Item className="option" onClick={fetchAll}>
                  Fetch all {reachable.length} repositories
                </Menu.Item>
              )}
              {t.remote && (
                <>
                  <Menu.Item
                    className="option"
                    onClick={() => sync(only, "fetch")}
                  >
                    Fetch {repo.name}
                  </Menu.Item>
                  <Menu.Item
                    className="option"
                    disabled={!t.canSync}
                    onClick={() => (t.ahead && t.behind ? act.integrate(repo) : sync(only, "pull"))}
                  >
                    Pull from {t.target}
                  </Menu.Item>
                  <Menu.Item
                    className="option"
                    disabled={!t.canSync}
                    onClick={() => sync(only, t.published ? "push" : "publish")}
                  >
                    Push to {t.target}
                  </Menu.Item>
                  {t.published && (
                    <Menu.Item className="option" onClick={() => act.force(repo)}>
                      Force push…
                    </Menu.Item>
                  )}
                  <Menu.Item className="option" onClick={() => act.pushTag(repo)}>
                    Push all tags
                  </Menu.Item>
                </>
              )}
              {t.remotes.length > 1 && (
                <Menu.RadioGroup value={t.remote} onValueChange={setRemote}>
                  <hr />
                  {t.remotes.map((name) => (
                    <Menu.RadioItem
                      key={name}
                      value={name}
                      className="option"
                      closeOnClick
                    >
                      Use {name}
                      <Menu.RadioItemIndicator>
                        <Check />
                      </Menu.RadioItemIndicator>
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

export default function TopBar(props) {
  const { project, repo, group, menu, setMenu, onExitSample, openSettings, picking } = props;
  const close = () => setMenu(null);
  const toggle = (name) => (open) => setMenu(open ? { name } : null);
  // The branch menu keeps its content while it fades out.
  const [branchMenu, setBranchMenu] = useState(null);
  if (menu?.name === "branch" && menu !== branchMenu) setBranchMenu(menu);
  const { status } = repo;
  const label = status?.operation?.branch ?? branchOf(repo);
  return (
    <div className="topbar" data-tauri-drag-region="">
      <div className="lead" data-tauri-drag-region="">
        <Segment
          className="project"
          icon={group.length === 1 && <Avatar repo={repo} />}
          label={project ? "Project" : "Repository"}
          value={project?.name ?? repo.name}
          title="Switch project (⌘P)"
          open={menu?.name === "project"}
          setOpen={toggle("project")}
        >
          <ProjectMenu {...props} close={close} />
        </Segment>
      </div>
      <Dnd drop={{ id: "to-branch", data: { type: "branches", id: repo.id }, disabled: !picking }}>
        {({ ref }) => (
          <div className={"branches" + (picking ? " target" : "")} ref={ref}>
            <Segment
              className="branch-name"
              label={picking ? "Drop to copy to a branch" : group.length > 1 ? "Branch in " + repo.name : "Branch"}
              value={label}
              title={label + " (⌘B)"}
              open={menu?.name === "branch"}
              setOpen={toggle("branch")}
            >
              {branchMenu && <BranchMenu {...props} menu={branchMenu} close={close} />}
            </Segment>
          </div>
        )}
      </Dnd>
      <Sync key={repo.id} {...props} />
      <span className="grow" data-tauri-drag-region="" />
      <button className="icon gear" aria-label="Settings" title="Settings (⌘,)" onClick={openSettings}>
        <Settings />
      </button>
      {onExitSample && (
        <button className="exit-sample" onClick={onExitSample}>
          Exit sample
        </button>
      )}
    </div>
  );
}
