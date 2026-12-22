import { Fragment, useEffect, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown, CloudUpload, ArrowDown, ArrowUp, RefreshCw } from "lucide-react";
import { Meta } from "./Side";
import { branchOf, plural, timeAgo, tracking } from "./repo";

function Segment({ className, label, value, title, open, setOpen, children }) {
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
        <span className="names">
          <small>{label}</small>
          <b>{value}</b>
        </span>
        <ChevronDown />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={0} collisionPadding={0} className="positioner">
          <Popover.Popup className="popup" aria-label={label}>
            <Fragment key={opening}>{children}</Fragment>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

// A search field above a list. Arrows walk through the list, Enter takes the first match.
function Finder({ label, query, setQuery, children }) {
  function keys(e) {
    const items = [...e.currentTarget.querySelectorAll("[data-item]")];
    const at = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") items[Math.min(at + 1, items.length - 1)]?.focus();
    else if (e.key === "ArrowUp" && at > 0) items[at - 1].focus();
    else if (e.key === "ArrowUp") e.currentTarget.querySelector("input").focus();
    else if (e.key === "Enter" && e.target.tagName === "INPUT") items[0]?.click();
    else return;
    e.preventDefault();
  }
  return (
    <div onKeyDown={keys}>
      <input
        autoFocus
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="options">{children}</div>
    </div>
  );
}

function Option({ name, note, current, disabled, onClick, children }) {
  return (
    <button
      data-item=""
      className={"option" + (current ? " current" : "")}
      aria-current={current ? "true" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="names">
        <b>{name}</b>
        {note && <small>{note}</small>}
      </span>
      {children}
    </button>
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

function ProjectMenu({
  projects,
  repos,
  project,
  repo,
  open,
  saveProject,
  removeProject,
  addFolder,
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
            <Meta
              changes={members(p).reduce((n, r) => n + (r.status?.count ?? 0), 0)}
            />
          </Option>,
          text &&
            members(p)
              .filter((r) => has(r.name))
              .map((r) => (
                <Option
                  key={p.id + ":" + r.id}
                  name={r.name}
                  note={p.name + " · " + branchOf(r)}
                  onClick={go(p.id, r.id)}
                >
                  <Meta changes={r.status?.count} />
                </Option>
              )),
        ])}
        {loose.length > 0 && (
          <h3>{projects.length ? "Not in a project" : "Repositories"}</h3>
        )}
        {loose.map((r) => (
          <Option
            key={r.id}
            name={r.name}
            note={branchOf(r)}
            current={!project && r === repo}
            onClick={go(null, r.id)}
          >
            <Meta changes={r.status?.count} />
          </Option>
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
        <Option
          name={
            project
              ? `Add repository to ${project.name}…`
              : "Add repository…"
          }
          onClick={() => {
            close();
            addFolder();
          }}
        />
      )}
    </>
  );
}

function BranchMenu({ repo, group, client, switchBranches, close }) {
  const [query, setQuery] = useState("");
  const [lists, setLists] = useState(null);
  const [failures, setFailures] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all(
      group.map((r) =>
        client.branches(r.id).then(
          (names) => [r.id, names],
          () => [r.id, []],
        ),
      ),
    ).then((entries) => active && setLists(new Map(entries)));
    return () => {
      active = false;
    };
  }, []);
  async function run(repos, branch, create) {
    if (busy) return;
    setBusy(true);
    const blocked = await switchBranches(
      repos.map((r) => r.id),
      branch,
      create,
    );
    setBusy(false);
    if (!blocked.length) return close();
    setFailures(
      blocked.map(({ id, reason }) => ({
        name: group.find((r) => r.id === id)?.name,
        reason,
      })),
    );
  }
  const text = query.trim();
  const own = lists?.get(repo.id) ?? [];
  const matches = own
    .filter((name) => name.toLowerCase().includes(text.toLowerCase()))
    .sort((a, b) => (b === text) - (a === text));
  const fresh = text.replace(/\s+/g, "-");
  const taken = lists && [...lists.values()].some((l) => l.includes(fresh));
  const elsewhere =
    text && !own.includes(fresh)
      ? group.filter((r) => lists?.get(r.id)?.includes(fresh))
      : [];
  const names = (list) => list.map((r) => r.name).join(", ");
  return (
    <>
      {failures.length > 0 && (
        <div role="alert">
          {group.length > 1 && <strong>No branches were switched</strong>}
          {failures.map((f, i) => (
            <p key={i}>
              {f.name && <b>{f.name}: </b>}
              {f.reason}
            </p>
          ))}
        </div>
      )}
      <Finder label="Find or create a branch" query={query} setQuery={setQuery}>
        {!lists && <p className="late">Loading branches…</p>}
        {matches.map((name) => {
          const having = group.filter((r) => lists.get(r.id).includes(name));
          const others = having.filter((r) => r !== repo);
          const current = name === repo.status?.branch;
          return (
            <div key={name} className="line-option">
              <Option
                name={name}
                note={others.length > 0 && "Also in " + names(others)}
                current={current}
                disabled={busy}
                onClick={() => (current ? close() : run([repo], name, false))}
              >
                {current && <span className="meta">Current</span>}
              </Option>
              {others.length > 0 &&
                having.some((r) => r.status?.branch !== name) && (
                  <button
                    className="link"
                    disabled={busy}
                    title={"Switch " + names(having)}
                    onClick={() => run(having, name, false)}
                  >
                    {having.length === 2
                      ? "Switch both"
                      : `Switch all ${having.length}`}
                  </button>
                )}
            </div>
          );
        })}
        {lists && fresh && !taken && (
          <>
            {matches.length > 0 && <hr />}
            <Option
              name={"Create " + fresh}
              note={"In " + repo.name}
              disabled={busy}
              onClick={() => run([repo], fresh, true)}
            />
            {group.length > 1 && (
              <Option
                name={`Create ${fresh} in all ${group.length}`}
                note={names(group)}
                disabled={busy}
                onClick={() => run(group, fresh, true)}
              />
            )}
          </>
        )}
        {elsewhere.length > 0 && (
          <Option
            name={"Create " + fresh}
            note={`In ${repo.name}. Already in ${names(elsewhere)}`}
            disabled={busy}
            onClick={() => run([repo], fresh, true)}
          />
        )}
        {lists && !matches.length && !text && <p>No branches yet</p>}
      </Finder>
    </>
  );
}

const working = {
  fetch: "Fetching…",
  pull: "Pulling…",
  push: "Pushing…",
  publish: "Publishing…",
};

function Sync({ repo, group, sync, setRemote }) {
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
    main = { icon: RefreshCw, label: working[busy], note: repo.name };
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
      note: timeAgo(repo.status?.fetched),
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
                    onClick={() => sync(only, "pull")}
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
  const { project, repo, group, menu, setMenu, onExitSample } = props;
  const close = () => setMenu(null);
  const toggle = (name) => (open) => setMenu(open ? name : null);
  return (
    <div className="topbar" data-tauri-drag-region="">
      <div className="lead" data-tauri-drag-region="">
        <Segment
          className="project"
          label={project ? "Project" : "Repository"}
          value={project?.name ?? repo.name}
          title="Switch project (⌘P)"
          open={menu === "project"}
          setOpen={toggle("project")}
        >
          <ProjectMenu {...props} close={close} />
        </Segment>
      </div>
      <Segment
        className="branches"
        label={group.length > 1 ? "Branch in " + repo.name : "Branch"}
        value={branchOf(repo)}
        title={branchOf(repo) + " (⌘B)"}
        open={menu === "branch"}
        setOpen={toggle("branch")}
      >
        <BranchMenu {...props} close={close} />
      </Segment>
      <Sync key={repo.id} {...props} />
      <span className="grow" data-tauri-drag-region="" />
      {onExitSample && (
        <button className="exit-sample" onClick={onExitSample}>
          Exit sample
        </button>
      )}
    </div>
  );
}
