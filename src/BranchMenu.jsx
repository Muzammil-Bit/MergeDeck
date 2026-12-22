import { useEffect, useState } from "react";
import { Ellipsis } from "lucide-react";
import { NoMatch } from "./Empty";
import { Finder, Option } from "./Finder";
import { plural, webAddress } from "./repo";
import { labelOf, refOf } from "./actions";
import { showDate } from "./settings";

const LIMIT = 80;

// Pick a branch to switch to, or for the action the menu was opened for.
export default function BranchMenu({ repo, group, client, act, openMenu, menu, close, openWorktree }) {
  const [query, setQuery] = useState("");
  const [lists, setLists] = useState(null);
  const [failed, setFailed] = useState(null);
  const [busy, setBusy] = useState(false);
  const { mode = "switch", commits } = menu;
  const switching = mode === "switch";
  const repos = switching ? group : [repo];
  const seen = repo.seen;
  useEffect(() => {
    let active = true;
    Promise.all(
      repos.map((r) =>
        client.git("branches", { id: r.id }).then(
          (found) => [r.id, found],
          () => [r.id, { main: null, list: [] }],
        ),
      ),
    ).then((entries) => active && setLists(new Map(entries)));
    return () => {
      active = false;
    };
  }, [seen]);
  async function run(targets, branch, options) {
    if (busy) return;
    setBusy(true);
    const ids = targets.map((r) => r.id);
    const blocked = await act.switchTo(ids, branch, options);
    setBusy(false);
    if (!blocked.length) return close();
    setFailed({
      list: blocked.map(({ id, reason }) => ({ name: group.find((r) => r.id === id)?.name, reason })),
      // Only local changes are in the way, and those can be put aside.
      retry: blocked.every((b) => b.dirty) && (() => run(targets, branch, { ...options, stash: true })),
    });
  }
  const text = query.trim();
  const { main, list: own = [] } = lists?.get(repo.id) ?? {};
  const locals = own.filter((b) => !b.remote);
  const here = new Set(locals.map((b) => b.name));
  const current = repo.status?.branch;
  const has = (r, name) => lists.get(r.id).list.some((b) => b.name === name);
  const found = own
    .filter((b) => (switching ? !b.remote || !here.has(b.name) : b.remote || b.name !== current))
    .filter((b) => labelOf(b).toLowerCase().includes(text.toLowerCase()));
  // An exact match first, then the default branch, then the most recent ones.
  const rank = (b) => (b.name === text) * 4 + (b.name === main) * 2 + !b.remote;
  const sorted = found.sort((a, b) => rank(b) - rank(a) || b.time - a.time);
  const shown = sorted.slice(0, LIMIT);
  const fresh = text.replace(/\s+/g, "-");
  const local = (r) => lists.get(r.id).list.some((b) => !b.remote && b.name === fresh);
  const taken = lists && repos.some(local);
  const elsewhere = text && !here.has(fresh) && lists ? group.filter((r) => r !== repo && lists.has(r.id) && local(r)) : [];
  const names = (list) => list.map((r) => r.name).join(", ");
  const uses = {
    merge: ["Bring a branch into " + current, (b) => act.merge(repo, b)],
    squash: [`Squash a branch into ${current}`, (b) => act.merge(repo, b, "squash")],
    rebase: [`Rebase ${current} onto a branch`, (b) => act.merge(repo, b, "rebase")],
    compare: [`Compare ${current} with a branch`, (b) => act.compare(repo, b)],
    cherryPick: [`Copy ${plural(commits?.length ?? 0, "commit")} to a branch`, (b) => act.cherryPick(repo, commits, b)],
  };
  function more(e, branch) {
    const isCurrent = !branch.remote && branch.name === current;
    const then = (work) => () => {
      close();
      work();
    };
    openMenu(e, [
      !isCurrent && { text: `Bring into ${current}…`, run: then(() => act.merge(repo, branch)) },
      !isCurrent && { text: `Rebase ${current} onto it…`, run: then(() => act.merge(repo, branch, "rebase")) },
      !isCurrent && { text: "Compare", run: then(() => act.compare(repo, branch)) },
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
      {failed && (
        <div role="alert">
          {group.length > 1 && <strong>No branches were switched</strong>}
          {failed.list.map((f, i) => (
            <p key={i}>
              {f.name && <b>{f.name}: </b>}
              {f.reason}
            </p>
          ))}
          {failed.retry && (
            <button className="plain" disabled={busy} onClick={failed.retry}>
              Stash changes and switch
            </button>
          )}
        </div>
      )}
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
    </>
  );
}
