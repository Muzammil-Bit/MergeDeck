import { type MouseEvent, useState } from "react";
import { Ellipsis, GitBranchPlus, GitMerge } from "lucide-react";
import { NoMatch } from "../ui/Empty";
import { Finder, Option } from "../ui/Finder";
import { useBranches } from "../data/branches";
import { isBusy, plural, webAddress } from "../data/repo";
import { labelOf, refOf } from "../app/actions";
import { showDate } from "../data/settings";
import type { Switch } from "../data/api";
import type { Act, Branch, BranchMode, Client, OpenMenu, Repo, TopMenu } from "../types";

const LIMIT = 80;

// Every branch of the project once, as recent as its newest copy.
function union(group: Repo[], lists: NonNullable<ReturnType<typeof useBranches>>) {
  const found = new Map<string, Branch>();
  for (const r of group)
    for (const b of lists.get(r.id)?.list ?? []) {
      const known = found.get(b.name);
      if (!known) found.set(b.name, b);
      else found.set(b.name, { ...(known.remote ? b : known), time: Math.max(known.time, b.time) });
    }
  return [...found.values()];
}

// Pick a branch to switch to, or for the action the menu was opened for.
export default function BranchMenu({
  repo,
  group,
  all,
  client,
  act,
  openMenu,
  menu,
  setMenu,
  close,
  openWorktree,
}: {
  repo: Repo;
  group: Repo[];
  /** A branch is chosen for every repository that has it. */
  all: boolean;
  client: Client;
  act: Act;
  openMenu: OpenMenu;
  menu: Extract<TopMenu, { name: "branch" }>;
  setMenu: (menu: TopMenu) => void;
  close: () => void;
  openWorktree: (repo: Repo, branch: Branch) => void;
}) {
  const [query, setQuery] = useState("");
  const { mode = "switch", commits = [] } = menu;
  const switching = mode === "switch";
  const repos = switching ? group : [repo];
  const lists = useBranches(client, repos);
  const busy = group.some(isBusy);
  function run(targets: Repo[], branch: string, options?: Omit<Switch, "branch">) {
    close();
    void act.switchFromMenu(targets.map((r) => r.id), branch, options);
  }
  const text = query.trim();
  const { main, list: own = [] } = lists?.get(repo.id) ?? {};
  const together = all && switching;
  const everywhere = together && lists ? union(group, lists) : [];
  const listed = together ? everywhere : own;
  const here = new Set(own.filter((b) => !b.remote).map((b) => b.name));
  const current = repo.status?.branch;
  const has = (r: Repo, name: string) => !!lists?.get(r.id)?.list.some((b) => b.name === name);
  const found = listed
    .filter((b) => (together || (switching ? !b.remote || !here.has(b.name) : b.remote || b.name !== current)))
    .filter((b) => labelOf(b).toLowerCase().includes(text.toLowerCase()));
  // An exact match first, then the default branch, then the most recent ones.
  const rank = (b: Branch) => Number(b.name === text) * 4 + Number(b.name === main) * 2 + Number(!b.remote);
  const sorted = found.sort((a, b) => rank(b) - rank(a) || b.time - a.time);
  const shown = sorted.slice(0, LIMIT);
  const fresh = text.replace(/\s+/g, "-");
  const local = (r: Repo) => !!lists?.get(r.id)?.list.some((b) => !b.remote && b.name === fresh);
  const taken = lists && repos.some(local);
  const elsewhere = !together && text && !here.has(fresh) && lists ? group.filter((r) => r !== repo && lists.has(r.id) && local(r)) : [];
  const names = (list: Repo[]) => list.map((r) => r.name).join(", ");
  const uses: Record<Exclude<BranchMode, "switch">, [title: string, run: (branch: Branch) => unknown]> = {
    merge: ["Merge a branch into " + current, (b) => act.merge(repo, b)],
    squash: [`Squash a branch into ${current}`, (b) => act.merge(repo, b, "squash")],
    rebase: [`Rebase ${current} onto a branch`, (b) => act.merge(repo, b, "rebase")],
    compare: [`Compare ${current} with a branch`, (b) => act.compare(repo, b)],
    cherryPick: [`Copy ${plural(commits.length, "commit")} to a branch`, (b) => act.cherryPick(repo, commits, b)],
  };
  const { status } = repo;
  const creates = switching && !all && status && !status.operation;
  const merges = creates && !client.sample && !status.detached && !status.unborn;
  function more(e: MouseEvent<HTMLElement>, branch: Branch) {
    const isCurrent = !branch.remote && branch.name === current;
    const then = (work: () => unknown) => () => {
      close();
      work();
    };
    openMenu(e, [
      !isCurrent && { text: `Merge into ${current}…`, run: then(() => act.merge(repo, branch)) },
      !isCurrent && { text: `Rebase ${current} onto it…`, run: then(() => act.merge(repo, branch, "rebase")) },
      !isCurrent && { text: "Compare", off: client.sample, run: then(() => act.compare(repo, branch)) },
      null,
      !branch.remote && { text: "Rename…", run: then(() => act.renameBranch(repo, branch)) },
      !isCurrent && !branch.folder && { text: "Open in a new worktree…", run: then(() => openWorktree(repo, branch)) },
      { text: "Copy name", run: then(() => act.copy(branch.name, branch.name)) },
      { text: "View on the web", off: !webAddress(repo) || !(branch.remote || branch.upstream), run: then(() => act.browse(repo, { branch: branch.name })) },
      null,
      { text: "Delete…", danger: true, run: then(() => act.deleteBranch(repo, branch)) },
    ]);
  }
  return (
    <>
      {!switching && <h3>{uses[mode][0]}</h3>}
      <Finder label={switching ? "Find or create a branch" : "Find a branch"} query={query} setQuery={setQuery}>
        {!lists && <p className="late">Loading branches…</p>}
        {shown.map((branch) => {
          const label = switching ? branch.name : labelOf(branch);
          const key = refOf(branch);
          if (!switching)
            return (
              <Option
                key={key}
                name={label}
                note={showDate(branch.time)}
                onClick={() => {
                  close();
                  uses[mode][1](branch);
                }}
              />
            );
          const having = group.filter((r) => has(r, branch.name));
          if (together) {
            const on = having.filter((r) => r.status?.branch === branch.name).length;
            return (
              <Option
                key={branch.name}
                name={label}
                note={having.length < group.length ? "Only in " + names(having) : on > 0 && on < having.length && `${on} of ${having.length} already on it`}
                current={on === having.length}
                disabled={busy}
                onClick={() => (on === having.length ? close() : run(having, branch.name))}
              >
                <span className="meta">{on === having.length ? "Current" : on > 0 || having.length < group.length ? "Switch " + having.length : ""}</span>
              </Option>
            );
          }
          const others = having.filter((r) => r !== repo);
          const isCurrent = branch.name === current;
          const notes = [
            branch.remote && "On " + branch.remote,
            branch.folder && !isCurrent && "Checked out elsewhere",
            others.length > 0 && "Also in " + names(others),
          ].filter(Boolean);
          return (
            <div key={key} className="line-option" onContextMenu={(e) => more(e, branch)}>
              <Option
                name={label}
                note={notes.join(" · ")}
                current={isCurrent}
                disabled={busy}
                onClick={() => (isCurrent ? close() : run([repo], branch.name, { base: branch.remote ?? null }))}
              >
                {isCurrent && <span className="meta">Current</span>}
              </Option>
              {others.length > 0 && having.some((r) => r.status?.branch !== branch.name) && (
                <button
                  className="link"
                  disabled={busy}
                  title={"Switch " + names(having)}
                  onClick={() => run(having, branch.name)}
                >
                  {having.length === 2 ? "Switch both" : `Switch all ${having.length}`}
                </button>
              )}
              <button className="icon more" aria-label={"More for " + branch.name} onClick={(e) => more(e, branch)}>
                <Ellipsis />
              </button>
            </div>
          );
        })}
        {sorted.length > LIMIT && <p>{plural(sorted.length - LIMIT, "more branch").replace("branchs", "branches")}. Type to narrow the list.</p>}
        {switching && lists && fresh && !taken && (
          <>
            {shown.length > 0 && <hr />}
            {!together && (
              <>
                <Option
                  name={"Create " + fresh}
                  note={(group.length > 1 ? `In ${repo.name}, from ` : "From ") + current}
                  disabled={busy}
                  onClick={() => run([repo], fresh, { create: true })}
                />
                {main && main !== current && here.has(main) && (
                  <Option
                    name={`Create ${fresh} from ${main}`}
                    note={group.length > 1 && "In " + repo.name}
                    disabled={busy}
                    onClick={() => run([repo], fresh, { create: true, base: "refs/heads/" + main })}
                  />
                )}
              </>
            )}
            {group.length > 1 && (
              <Option
                name={`Create ${fresh} in all ${group.length}`}
                note={names(group)}
                disabled={busy}
                onClick={() => run(group, fresh, { create: true })}
              />
            )}
          </>
        )}
        {switching && elsewhere.length > 0 && (
          <Option
            name={"Create " + fresh}
            note={`In ${repo.name}. Already in ${names(elsewhere)}`}
            disabled={busy}
            onClick={() => run([repo], fresh, { create: true })}
          />
        )}
        {lists && !shown.length && (!text || !switching) && (text ? <NoMatch text={text} /> : <p>No branches yet</p>)}
      </Finder>
      {creates && (
        <>
          <hr />
          <div className="menu-foot">
            <button
              className="option"
              disabled={busy}
              onClick={() => {
                close();
                act.newBranch(repo);
              }}
            >
              <GitBranchPlus />
              <span className="names">New branch…</span>
            </button>
          </div>
          {merges && (
            <div className="menu-foot">
              <button className="option" disabled={busy} onClick={() => setMenu({ name: "branch", mode: "merge" })}>
                <GitMerge />
                <span className="names">Merge a branch into {current}…</span>
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
