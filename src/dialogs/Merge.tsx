import { Fragment, type KeyboardEvent, useEffect, useId, useState } from "react";
import { CircleCheck, GitBranch, GitMerge, Search, TriangleAlert, X } from "lucide-react";
import { Frame, Title } from "./Dialog";
import { useSaving } from "./saving";
import { NoMatch } from "../ui/Empty";
import Rows from "../ui/Rows";
import Slider from "../ui/Slider";
import { useBranches } from "../data/branches";
import { plural, problem } from "../data/repo";
import { showDate } from "../data/settings";
import { labelOf, refOf } from "../app/actions";
import type { Comparison } from "../data/api";
import type { Branch, MergeKind, ViewArgs, ViewProps } from "../types";

const ways: Record<MergeKind, [name: string, hint: string]> = {
  merge: ["Merge", "Keeps every commit and adds a merge commit."],
  squash: ["Squash", "Adds everything as one new commit."],
  rebase: ["Rebase", "Puts your commits on top of that branch."],
};

const SHOWN = 4;

// Pick a branch and merge it, or rebase onto it. It says beforehand what will happen and where it will stop.
export default function Merge({
  client,
  act,
  manage,
  repo,
  branch: first,
  how: start,
  close,
}: Pick<ViewProps, "client" | "act" | "manage" | "close"> & ViewArgs["merge"]) {
  const list = useId();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(first ? refOf(first) : null);
  const [how, setHow] = useState<MergeKind>(start);
  const [read, setRead] = useState<{ ref: string; state?: Comparison; error?: string } | null>(null);
  const current = repo.status!.branch;
  const found = useBranches(client, [repo])?.get(repo.id);

  const text = query.trim().toLowerCase();
  // Local branches come first, then those of each remote. Within them the default branch, then the most recent.
  const branches = (found?.list ?? [])
    .filter((b) => (b.remote || b.name !== current) && labelOf(b).toLowerCase().includes(text))
    .sort(
      (a, b) =>
        (a.remote ?? "").localeCompare(b.remote ?? "") || Number(b.name === found!.main) - Number(a.name === found!.main) || b.time - a.time,
    );
  const groups = branches.flatMap((b, i) => (i && b.remote === branches[i - 1].remote ? [] : [i]));
  // A picked branch that is gone leaves nothing picked, so another one is never merged in its place.
  const exact = branches.findIndex((b) => [b.name, labelOf(b)].some((name) => name.toLowerCase() === text));
  const at = picked ? branches.findIndex((b) => refOf(b) === picked) : Math.max(0, exact);
  const branch: Branch | undefined = branches[at];
  const ref = branch && refOf(branch);

  useEffect(() => {
    if (!ref) return;
    let active = true;
    // Walking through the list does not start Git for every branch on the way.
    const timer = setTimeout(
      () =>
        client.git("compare", { id: repo.id, other: ref }).then(
          (state) => active && setRead({ ref, state }),
          (e) => active && setRead({ ref, error: problem(e).text }),
        ),
      120,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ref]);
  const { state, error: unread } = (read?.ref === ref && read) || {};

  const { busy, error: failed, clear, submit } = useSaving(
    async () => close(await act.combine(repo, branch!, how)),
    () => {},
    !!state?.behind,
  );
  const error = failed ?? unread;
  const dismiss = () => !busy && close();
  function pick(next: Branch | undefined) {
    if (!next || busy) return;
    setPicked(refOf(next));
    clear();
  }
  function keys(e: KeyboardEvent) {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    pick(branches[at + step]);
  }
  return (
    <Frame look="merge" close={dismiss}>
      <header>
        <GitMerge />
        <Title>
          {how === "rebase" ? `Rebase ${current} onto` : `${ways[how][0]} into ${current}`}
          {manage.group.length > 1 && <small>{repo.name}</small>}
        </Title>
        <button type="button" className="icon" aria-label="Close" title="Close" disabled={busy} onClick={dismiss}>
          <X />
        </button>
      </header>
      <form onSubmit={submit}>
        <label className="filter">
          <Search />
          <input
            role="combobox"
            aria-label="Find a branch"
            aria-expanded="true"
            aria-controls={list}
            aria-activedescendant={branch && `${list}-${at}`}
            placeholder="Find a branch"
            spellCheck={false}
            autoComplete="off"
            readOnly={busy}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(null);
              clear();
            }}
            onKeyDown={keys}
          />
        </label>
        {branches.length ? (
          <Rows
            key={text}
            id={list}
            className="list"
            place="merge"
            role="listbox"
            aria-label="Branches"
            count={branches.length}
            height={32}
            gaps={groups}
            gap={26}
            reveal={at}
          >
            {(i) => {
              const b = branches[i];
              return (
                <Fragment key={refOf(b)}>
                  {groups.includes(i) && <h3 className="day">{b.remote ? "On " + b.remote : "On this computer"}</h3>}
                  <div
                    id={`${list}-${i}`}
                    role="option"
                    aria-selected={i === at}
                    className={"file" + (i === at ? " on" : "")}
                    title={labelOf(b)}
                    // The search field keeps the focus, so the arrow keys go on from here.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(b)}
                  >
                    <GitBranch />
                    <span className="names">
                      <span>{b.name}</span>
                    </span>
                    <small>{showDate(b.time)}</small>
                  </div>
                </Fragment>
              );
            }}
          </Rows>
        ) : (
          <div className="list">
            {!found ? <p className="late">Loading branches…</p> : text ? <NoMatch text={query} /> : <p>There is no other branch yet.</p>}
          </div>
        )}
        <div className="outcome" aria-live="polite">
          {error ? (
            <p role="alert">{error}</p>
          ) : !branch ? (
            <p>Pick a branch to see what will happen.</p>
          ) : !state ? (
            <p className="late">Checking for conflicts…</p>
          ) : !state.behind ? (
            <p>
              <CircleCheck />
              {current} already has everything from {labelOf(branch)}.
            </p>
          ) : (
            <>
              {state.conflicts.length ? (
                <>
                  <p className="warn">
                    <TriangleAlert />
                    {plural(state.conflicts.length, "file")} {how === "rebase" ? "may" : "will"} have conflicts
                  </p>
                  <ul className="names-list">
                    {state.conflicts.slice(0, SHOWN).map((file) => (
                      <li key={file}>{file}</li>
                    ))}
                    {state.conflicts.length > SHOWN && <li>and {state.conflicts.length - SHOWN} more</li>}
                  </ul>
                </>
              ) : (
                <p className="fine">
                  <CircleCheck />
                  {plural(state.behind, "new commit")} from {labelOf(branch)}, no conflicts
                </p>
              )}
              <small>{ways[how][1]}</small>
            </>
          )}
        </div>
        <footer>
          <Slider picked={how} className="modes" role="group" aria-label="How to combine them">
            {(Object.keys(ways) as MergeKind[]).map((way) => (
              <button key={way} type="button" aria-pressed={how === way} disabled={busy} onClick={() => setHow(way)}>
                {ways[way][0]}
              </button>
            ))}
          </Slider>
          <button className="primary" disabled={busy || !state?.behind} aria-busy={busy}>
            <span>{busy ? "Working…" : ways[how][0]}</span>
          </button>
        </footer>
      </form>
    </Frame>
  );
}
