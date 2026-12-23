import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { Archive, Ellipsis, Layers, Search, SquareArrowRight, SquareDot, SquareMinus, SquarePlus, TriangleAlert, UserPlus, X } from "lucide-react";
import Avatar, { Person } from "../ui/Avatar";
import Rows from "../ui/Rows";
import { Dnd } from "../app/dnd";
import { type Part, leftOut, sharedBranch, timeline } from "../data/together";
import { branchOf, commitPlan, isBusy, isConflict, isLocked, kindOf, nameOf, plural, short, tracking, webAddress } from "../data/repo";
import { signsOff } from "../app/actions";
import { editorName, showDate, fullDate, useSettings } from "../data/settings";
import type { Change, Comparison, OperationKind } from "../data/api";
import type {
  Act,
  Client,
  Commit,
  Compared,
  Draft,
  DragData,
  Drop,
  Memory,
  MenuItems,
  OpenMenu,
  PickBranch,
  Repo,
  SharedDraft,
  Stash,
  Status,
  Update,
} from "../types";

interface Props {
  client: Client;
  repo: Repo;
  repos: Repo[];
  /** The repositories that are on screen. */
  visible: number[];
  open: (id: number) => void;
  beside: (id: number) => void;
  /** All repositories are listed together. `repo` is the one whose file or commit is on screen. */
  all: boolean;
  setAll: (all: boolean) => void;
  showTab: (tab: Repo["tab"]) => void;
  /** Shows a repository in the pane without leaving the others. */
  focus: (id: number) => void;
  draft: SharedDraft;
  setDraft: (changes: Partial<SharedDraft>) => void;
  commitAll: (targets?: Repo[], skipHooks?: boolean) => unknown;
  /** Changes every repository in the list on the left. */
  updateShown: (changes: Partial<Repo>) => void;
  /** The search field that was opened by hand. */
  finder: "filter" | "search" | null;
  setFinder: (finder: "filter" | "search" | null) => void;
  update: Update;
  act: Act;
  openMenu: OpenMenu;
  repoMenu: (repo: Repo) => MenuItems;
  pickBranch: PickBranch;
  readMore: (id: number) => void;
  /** Where the dragged commits would land. */
  hint: Drop | null;
  memory: Memory;
}

/** What the side column highlights. Without anything, `empty` and `why` tell the reason. */
export interface Selection {
  files?: Change[];
  file?: Change;
  commit?: Commit;
  commits?: Commit[];
  stash?: Stash;
  empty?: string | null;
  why?: "unborn" | "log" | "search" | "track" | "even" | "stash" | "error" | "filter" | "clean";
}

// Parts of the side column that are only there once the repository was read.
const statusOf = (repo: Repo): Status => repo.status!;

export function Check({
  label,
  checked,
  mixed,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      tabIndex={-1}
      ref={(el) => {
        if (el) el.indeterminate = !!mixed;
      }}
      checked={!!checked}
      // Fading the box on every refresh would flicker, so only its behaviour changes.
      aria-disabled={disabled || undefined}
      onChange={() => !disabled && onChange()}
    />
  );
}

export function Meta({ changes = 0, ahead = 0, behind = 0 }: { changes?: number; ahead?: number; behind?: number }) {
  return (
    <span className="meta">
      {behind > 0 && <span title={plural(behind, "commit") + " to pull"}>↓{behind}</span>}
      {ahead > 0 && <span title={plural(ahead, "commit") + " to push"}>↑{ahead}</span>}
      {changes > 0 && <b title={plural(changes, "changed file")}>{changes}</b>}
    </span>
  );
}

export function Path({ name }: { name: string }) {
  const cut = name.lastIndexOf("/", name.length - 2) + 1;
  return (
    <span className="path">
      <i>{name.slice(0, cut)}</i>
      <span>{name.slice(cut)}</span>
    </span>
  );
}

// Shows why a row is in the list.
function mark(text: string, find: string): ReactNode {
  const at = find ? text.toLowerCase().indexOf(find.toLowerCase()) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + find.length)}</mark>
      {text.slice(at + find.length)}
    </>
  );
}

/** In a list the name comes first, because that is what people look for. */
export function FileName({ name, find = "" }: { name: string; find?: string }) {
  const cut = name.lastIndexOf("/", name.length - 2) + 1;
  return (
    <span className="path first">
      <span>{mark(name.slice(cut), find)}</span>
      {cut > 0 && <i>{mark(name.slice(0, cut - 1), find)}</i>}
    </span>
  );
}

const symbols = {
  Modified: SquareDot,
  New: SquarePlus,
  Deleted: SquareMinus,
  Renamed: SquareArrowRight,
  Conflict: TriangleAlert,
};

/** What happened to a file. The shapes differ too, so nobody has to tell the colours apart. */
export function Kind({ code }: { code: string }) {
  const kind = kindOf(code);
  const Symbol = symbols[kind];
  return (
    <em className={kind.toLowerCase()} role="img" aria-label={kind} title={kind}>
      <Symbol />
    </em>
  );
}

function RepoList({
  repos,
  current,
  visible,
  open,
  beside,
  all,
  setAll,
  openMenu,
  repoMenu,
}: Pick<Props, "repos" | "visible" | "open" | "beside" | "all" | "setAll" | "openMenu" | "repoMenu"> & { current: number }) {
  const shared = sharedBranch(repos)?.name;
  return (
    <div className="repos" role="group" aria-label="Repositories">
      <div className={"repo every" + (all ? " on" : "")}>
        <button aria-current={all ? "true" : undefined} onClick={() => setAll(true)}>
          <Layers />
          <b>All repositories</b>
          <span className="grow" />
          <Meta changes={repos.reduce((n, r) => n + (r.status?.files.length ?? 0), 0)} />
        </button>
      </div>
      {repos.map((repo, i) => {
        const { ahead, behind } = tracking(repo);
        const branch = repo.switching ?? branchOf(repo);
        const operation = repo.status?.operation;
        return (
          <Dnd key={repo.id} drag={{ id: "repo:" + repo.id, data: { type: "repo", id: repo.id } }}>
            {({ ref, listeners, describedBy }) => (
              <div
                className={
                  "repo" +
                  (!all && repo.id === current ? " on" : "") +
                  (visible.length > 1 && visible.includes(repo.id) ? " shown" : "")
                }
                data-repo={repo.id}
                onContextMenu={(e) => openMenu(e, repoMenu(repo))}
              >
                <button
                  ref={ref}
                  {...listeners}
                  aria-describedby={describedBy}
                  aria-current={!all && repo.id === current ? "true" : undefined}
                  title={repo.path + "\n" + branch}
                  onClick={(e) => (e.shiftKey ? beside : open)(repo.id)}
                >
                  <Avatar repo={repo} size={16} />
                  <b>{repo.name}</b>
                  {/* The branch most of them are on is in the bar above. */}
                  <small className="branch">{branch !== shared && branch}</small>
                  {operation && <em className="warn">{doing[operation.kind]}</em>}
                  <Meta changes={repo.status?.files.length} {...(!operation && { ahead, behind })} />
                  {i < 9 && <kbd>⌘{i + 1}</kbd>}
                </button>
              </div>
            )}
          </Dnd>
        );
      })}
    </div>
  );
}

type Keys = Partial<Pick<MouseEvent, "metaKey" | "ctrlKey" | "shiftKey">>;
type Choose = (target: string, event: Keys, everything?: string[]) => void;

// The next selection after a click or an arrow key, for files and commits alike.
export function select(items: string[], chosen: string[], focus: string | undefined, target: string, event: Keys) {
  if (event.metaKey || event.ctrlKey) {
    const next = chosen.includes(target) ? chosen.filter((x) => x !== target) : [...chosen, target];
    return next.length ? next : [target];
  }
  if (event.shiftKey) {
    // Extend from the end of the selection that stays put.
    const anchor = items.indexOf(chosen[0] ?? focus!);
    const at = items.indexOf(target);
    const range = items.slice(Math.min(anchor, at), Math.max(anchor, at) + 1);
    return at < anchor ? range.reverse() : range;
  }
  return [target];
}

const arrows: Partial<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

function listKeys(e: KeyboardEvent, items: string[], focus: string, choose: Choose) {
  const step = arrows[e.key];
  if (step) {
    e.preventDefault();
    const next = items[items.indexOf(focus) + step];
    if (next) choose(next, { shiftKey: e.shiftKey });
  } else if (e.key === "a" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    choose(focus, {}, items);
  }
}

function FileRow({
  repo,
  file,
  find,
  on,
  disabled,
  onSelect,
  onMenu,
  stage,
}: {
  repo: Repo;
  file: Change;
  find: string;
  on: boolean;
  disabled: boolean;
  onSelect: (e: MouseEvent<HTMLElement>) => void;
  onMenu: (e: MouseEvent<HTMLElement>) => void;
  stage: () => void;
}) {
  return (
    <div
      id={`file-${repo.id}-${file.name}`}
      role="option"
      aria-selected={on}
      className={"file" + (on ? " on" : "")}
      title={file.from ? `${file.from} → ${file.name}` : file.name}
      onClick={onSelect}
      onContextMenu={onMenu}
    >
      <span onClick={(e) => e.stopPropagation()} className={"tick" + (isConflict(file) ? " blocked" : "")}>
        <Check
          label={"Include " + file.name}
          checked={file.staged && !file.unstaged}
          mixed={file.staged && file.unstaged}
          disabled={disabled || isConflict(file)}
          onChange={stage}
        />
      </span>
      <FileName name={file.name} find={find} />
      <Kind code={file.code} />
    </div>
  );
}

// What every commit message has, for one repository or for all of them.
function Message({
  name,
  id,
  draft,
  change,
  options,
  notes,
  placeholder = "Summary",
  client,
  openMenu,
  children,
}: Pick<Props, "client" | "openMenu"> & {
  name: string;
  /** The repository whose authors are suggested. */
  id: number;
  draft: Draft;
  change: (changes: Partial<Draft>) => void;
  options: MenuItems;
  /** Options that are on, so they are not forgotten. */
  notes: (string | false)[];
  placeholder?: string;
  children: ReactNode;
}) {
  const { summaryLimit } = useSettings();
  const { summary, body, coauthors } = draft;
  const long = summaryLimit > 0 && summary.length > summaryLimit;
  const [people, setPeople] = useState<string[]>([]);
  const list = useId();
  const adding = coauthors !== null;
  useEffect(() => {
    if (!adding) return;
    let active = true;
    client.git("authors", { id }).then((found) => active && setPeople(found), () => {});
    return () => {
      active = false;
    };
  }, [id, adding]);
  const already = (coauthors ?? "").split(",").slice(0, -1);
  const start = already.length ? already.join(",") + ", " : "";
  const note = notes.filter(Boolean).join(", ");
  return (
    <div className="box">
      <div className="summary">
        <input
          data-summary=""
          aria-label={name + " summary"}
          placeholder={placeholder}
          value={summary}
          onChange={(e) => change({ summary: e.target.value })}
        />
        {long && (
          <small className="warn" title={`Longer than ${summaryLimit} characters. Many tools cut it off, so put details in the description.`}>
            {summary.length}
          </small>
        )}
        <button
          type="button"
          className="icon"
          aria-label="Commit options"
          title="Commit options"
          onClick={(e) => openMenu(e, [...options.slice(0, 1), { text: "Add co-authors", checked: adding, run: () => change({ coauthors: adding ? null : "" }) }, ...options.slice(1)])}
        >
          <Ellipsis />
        </button>
      </div>
      <textarea
        rows={3}
        aria-label={name + " description"}
        placeholder="Description (optional)"
        value={body}
        onChange={(e) => change({ body: e.target.value })}
      />
      {adding && (
        <label className="coauthors">
          <UserPlus />
          <input
            aria-label="Co-authors"
            placeholder="Name <email>, separated by commas"
            list={list}
            value={coauthors}
            onChange={(e) => change({ coauthors: e.target.value })}
          />
          <datalist id={list}>
            {people.slice(0, 200).map((name) => (
              <option key={name} value={start + name} />
            ))}
          </datalist>
        </label>
      )}
      {note && <small className="state">{note[0].toUpperCase() + note.slice(1)}</small>}
      {children}
    </div>
  );
}

function Failure({ repo, name, update, disabled, skip }: Pick<Props, "repo" | "update"> & { name?: string; disabled: boolean; skip: () => void }) {
  const { text, hook } = repo.failure!;
  return (
    <div role="alert">
      <button type="button" className="icon" aria-label="Dismiss" onClick={() => update(repo.id, { failure: null })}>
        <X />
      </button>
      {(name || hook) && <strong>{hook ? `A commit hook stopped this commit${name ? " in " + name : ""}` : `Could not commit in ${name}`}</strong>}
      <p>{text}</p>
      {hook && (
        <button type="button" className="plain" disabled={disabled} onClick={skip}>
          Commit without hooks
        </button>
      )}
    </div>
  );
}

const sends = (e: KeyboardEvent) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.altKey;

function CommitForm({
  repo,
  repos,
  files,
  hidden,
  conflict,
  update,
  act,
  openMenu,
  client,
}: Pick<Props, "repo" | "repos" | "update" | "act" | "openMenu" | "client"> & { files: Change[]; hidden: number; conflict?: boolean }) {
  const { id } = repo;
  const status = statusOf(repo);
  const staged = files.filter((f) => f.staged);
  const ready = !isLocked(repo) && !conflict && !!repo.summary.trim();
  const signed = signsOff(repo);
  const [running, setRunning] = useState(false);
  async function commit(options?: Parameters<Act["commit"]>[2]) {
    if (!ready) return;
    setRunning(true);
    await act.commit(repo, hidden, options);
    setRunning(false);
  }
  const where = repos.length > 1 ? repo.name : status.branch;
  return (
    <form
      className="commit"
      onSubmit={(e) => {
        e.preventDefault();
        void commit();
      }}
      onKeyDown={(e) => {
        if (!sends(e)) return;
        e.preventDefault();
        void commit();
      }}
    >
      {repo.failure && <Failure repo={repo} update={update} disabled={!ready} skip={() => commit({ skipHooks: true })} />}
      <Message
        {...{ id, client, openMenu }}
        name={repo.name}
        draft={repo}
        change={(changes) => update(id, changes)}
        placeholder={repo.amend ? "Summary of the amended commit" : undefined}
        options={[
          { text: "Amend last commit", checked: !!repo.amend, off: status.unborn, run: () => act.amend(repo) },
          { text: "Sign off", checked: signed, run: () => update(id, { signOff: !signed }) },
          { text: "Skip commit hooks", checked: repo.skipHooks, run: () => update(id, { skipHooks: !repo.skipHooks }) },
        ]}
        notes={[signed && "signed off", repo.skipHooks && "commit hooks skipped"]}
      >
        <button className="primary" disabled={!ready || running} aria-busy={running}>
          <span>
            {running
              ? repo.progress || "Committing…"
              : conflict
                ? "Resolve conflicts to commit"
                : repo.amend
                  ? staged.length
                    ? `Amend last commit with ${plural(staged.length, "file")}`
                    : "Amend last commit"
                  : staged.length
                    ? `Commit ${plural(staged.length, "file")} to ${where}`
                    : repo.summary.trim()
                      ? "Commit without changes"
                      : "Tick files to commit"}
          </span>
        </button>
        {repo.amend && (
          <button type="button" className="quiet" onClick={() => act.amend(repo)}>
            Cancel amend
          </button>
        )}
      </Message>
    </form>
  );
}

// One message for everything that is ticked in the project.
function CommitAll({ repo, repos, draft, setDraft, commitAll, update, openMenu, client }: Props) {
  const plan = commitPlan(repos);
  const [running, setRunning] = useState(false);
  const ready = !running && plan.targets.length > 0 && !!draft.summary.trim() && !plan.targets.some(isLocked);
  const signed = signsOff(draft);
  async function commit(targets?: Repo[], skipHooks?: boolean) {
    if (!ready) return;
    setRunning(true);
    await commitAll(targets, skipHooks);
    setRunning(false);
  }
  const where = plan.targets.length === 1 ? "to " + plan.targets[0].name : `in ${plan.targets.length} repositories`;
  return (
    <form
      className="commit"
      onSubmit={(e) => {
        e.preventDefault();
        void commit();
      }}
      onKeyDown={(e) => {
        if (!sends(e)) return;
        e.preventDefault();
        void commit();
      }}
    >
      {repos.map((r) => {
        const why = leftOut(r);
        return why && <small key={r.id}>{`${r.name} is left out ${why}.`}</small>;
      })}
      {repos.map((r) => r.failure && <Failure key={r.id} repo={r} name={r.name} update={update} disabled={!ready} skip={() => commit([r], true)} />)}
      <Message
        {...{ client, openMenu, draft }}
        id={repo.id}
        name="All repositories"
        change={setDraft}
        options={[
          { text: "Amend last commit (choose one repository first)", off: true },
          { text: "Sign off", checked: signed, run: () => setDraft({ signOff: !signed }) },
          { text: "Skip commit hooks", checked: draft.skipHooks, run: () => setDraft({ skipHooks: !draft.skipHooks }) },
        ]}
        notes={[signed && "signed off", draft.skipHooks && "commit hooks skipped"]}
      >
        <button className="primary" disabled={!ready} aria-busy={running}>
          <span>{running ? "Committing…" : plan.files ? `Commit ${plural(plan.files, "file")} ${where}` : "Tick files to commit"}</span>
        </button>
      </Message>
    </form>
  );
}

const doing: Record<OperationKind, string> = {
  merge: "Merging",
  squash: "Squashing",
  rebase: "Rebasing",
  "cherry-pick": "Copying commits",
  revert: "Reverting",
};

function Operation({ repo, act }: Pick<Props, "repo" | "act">) {
  const { operation, files } = statusOf(repo);
  const { kind, name, branch, step, total } = operation!;
  const left = files.filter(isConflict).length;
  const locked = isLocked(repo);
  return (
    <div className="operation" role="status">
      {repo.failure && <div role="alert">{repo.failure.text}</div>}
      <strong>
        {kind === "rebase" ? `Rebasing ${branch ?? "commits"} onto ${name}` : name || doing[kind]}
        {total > 1 && ` (${step} of ${total})`}
      </strong>
      <p>{left ? plural(left, "conflict") + " left to resolve" : "All conflicts are resolved."}</p>
      <div className="buttons">
        <button className="plain" disabled={locked} onClick={() => act.finish(repo, "abort")}>
          Stop
        </button>
        {["rebase", "cherry-pick", "revert"].includes(kind) && left > 0 && (
          <button className="plain" disabled={locked} onClick={() => act.finish(repo, "skip")}>
            Skip commit
          </button>
        )}
        <button className="primary" disabled={locked || left > 0} onClick={() => act.finish(repo, "continue")}>
          <span>{repo.busy ? "Working…" : kind === "merge" || kind === "squash" ? "Commit merge" : "Continue"}</span>
        </button>
      </div>
    </div>
  );
}

function LastCommit({ repo, act }: Pick<Props, "repo" | "act">) {
  const last = statusOf(repo).last!;
  return (
    <div className="last">
      <span className="names" title={`${last.title}\n${showDate(last.time)}`}>
        <small>Committed “{last.title}”</small>
      </span>
      <button className="link" disabled={isBusy(repo)} onClick={() => act.undoCommit(repo)}>
        Undo
      </button>
    </div>
  );
}

// Opened with the search icon, and there for as long as it has text.
function Find({
  label,
  placeholder,
  value,
  change,
  close,
  focus,
  ...kind
}: {
  label: string;
  placeholder: string;
  value: string;
  change: (value: string) => void;
  close: () => void;
  focus: boolean;
  "data-filter"?: string;
  "data-search"?: string;
}) {
  return (
    <label className="filter">
      <Search />
      <input
        {...kind}
        autoFocus={focus}
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        value={value}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          const list = e.currentTarget.closest(".side")!.querySelector<HTMLElement>(".list");
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
            list?.focus();
          } else if (e.key === "ArrowDown" && list) {
            e.preventDefault();
            list.focus();
          }
        }}
      />
      <button type="button" className="icon" aria-label="Close search" title="Close search" onClick={close}>
        <X />
      </button>
    </label>
  );
}

const textOf = (repo: Repo) => repo.filter.trim().toLowerCase();
const shownIn = (repo: Repo) => {
  const files = repo.status?.files ?? [];
  const text = textOf(repo);
  return text ? files.filter((f) => f.name.toLowerCase().includes(text)) : files;
};
const blocks = (repo: Repo) => isLocked(repo) || !!repo.status?.files.some(isConflict);
const ticks = (files: Change[]) => {
  const checked = files.length > 0 && files.every((f) => f.staged && !f.unstaged);
  return { checked, mixed: !checked && files.some((f) => f.staged) };
};

/** A row in the list of changes. Without a file it is the heading of a repository. */
interface Row {
  repo: Repo;
  file?: Change;
}

function Changes(props: Props & { selected?: Change }) {
  const { repo, repos, all, selected, act, update, updateShown, open, focus: show, openMenu, client, memory, finder, setFinder } = props;
  const members = all ? repos.filter((r) => r.status?.files.length) : [repo];
  const lists = new Map(members.map((r) => [r, shownIn(r)]));
  const rows: Row[] = members.flatMap((r) => {
    const files = lists.get(r)!.map((file) => ({ repo: r, file }));
    return all && files.length ? [{ repo: r }, ...files] : files;
  });
  const shown = [...lists.values()].flat();
  const total = members.reduce((n, r) => n + statusOf(r).files.length, 0);
  const text = textOf(repo);
  const staged = members.reduce((n, r) => n + statusOf(r).files.filter((f) => f.staged).length, 0);
  const hidden = staged - shown.filter((f) => f.staged).length;
  const chosen = new Set(repo.files);
  if (selected) chosen.add(selected.name);
  const at = selected ? rows.findIndex((row) => row.repo === repo && row.file === selected) : -1;
  const free = members.filter((r) => !blocks(r) && lists.get(r)!.length);
  const namesIn = (r: Repo) => lists.get(r)!.map((f) => f.name);
  function choose(r: Repo, name: string, event: Keys, everything?: string[]) {
    const here = r === repo;
    update(r.id, { file: name, files: everything ?? (here ? select(namesIn(r), r.files, selected?.name, name, event) : [name]) });
    if (!here) show(r.id);
  }
  // Acting on one of several selected files means all of them.
  function together(r: Repo, file: Change) {
    const picked = r === repo && chosen.has(file.name) ? lists.get(r)!.filter((f) => chosen.has(f.name)) : [];
    return picked.length > 1 ? picked : [file];
  }
  function stage(r: Repo, file: Change) {
    const group = together(r, file);
    // A file outside of the selection replaces it, so later actions do not reach the old one.
    const next = { file: file.name, ...(group.length === 1 && { files: [file.name] }) };
    act.stage(r, group.filter((f) => !isConflict(f)), file.unstaged, next);
  }
  function stageMany(list: Repo[], on: boolean) {
    for (const r of list) if (!blocks(r)) void (text ? act.stage(r, lists.get(r)!, on) : act.stageAll(r, on));
  }
  function menu(e: MouseEvent<HTMLElement>, r: Repo, file: Change) {
    const locked = isBusy(r);
    const status = statusOf(r);
    const group = together(r, file);
    if (r !== repo || !chosen.has(file.name)) choose(r, file.name, {});
    const one = group.length === 1;
    const name = nameOf(file.name);
    const folder = file.name.includes("/") && file.name.slice(0, file.name.lastIndexOf("/"));
    const extension = name.lastIndexOf(".") > 0 && name.slice(name.lastIndexOf("."));
    const gone = file.code === "D";
    openMenu(e, [
      { text: one ? "Discard changes" : `Discard changes to ${group.length} files`, off: locked, danger: true, run: () => act.discard(r, group) },
      { text: one ? "Stash this file…" : `Stash ${group.length} files…`, off: locked || status.files.some(isConflict) || status.unborn || group.some((f) => f.from), run: () => act.stash(r, group.map((f) => f.name)) },
      null,
      one && {
        text: "Ignore",
        items: [
          { text: name, run: () => act.ignore(r, file.name, "file") },
          !!folder && { text: "Everything in " + folder, run: () => act.ignore(r, file.name, "folder") },
          !!extension && { text: `All ${extension} files`, run: () => act.ignore(r, file.name, "extension") },
        ].filter(Boolean),
      },
      one && { text: "Show its history", off: ["?", "A"].includes(file.code), run: () => act.trackFile(r, file.from ?? file.name) },
      { text: "Copy path", run: () => act.copy(group.map((f) => r.path + "/" + f.name).join("\n"), one ? "the path" : "the paths") },
      { text: "Copy path in repository", run: () => act.copy(group.map((f) => f.name).join("\n"), one ? "the path" : "the paths") },
      null,
      one && { text: `Open in ${editorName()}`, off: gone, run: () => act.openEditor(r, file.name) },
      one && { text: "Open with its usual app", off: gone, run: () => act.launch(r, file.name) },
      one && { text: "Show in folder", off: gone, run: () => act.reveal(r, file.name) },
    ]);
  }
  const clear = () => {
    updateShown({ filter: "" });
    setFinder(null);
  };
  const finding = finder === "filter" || !!repo.filter;
  return (
    <>
      {finding && (
        <Find
          data-filter=""
          label="Filter files"
          placeholder="Filter files"
          value={repo.filter}
          change={(filter) => {
            updateShown({ filter });
            // The pane follows to a repository that has a match.
            const match = [repo, ...members].find((r) => shownIn({ ...r, filter }).length);
            if (match && match !== repo) show(match.id);
          }}
          close={clear}
          focus={finder === "filter"}
        />
      )}
      <div className="all">
        <label className={free.length ? undefined : "blocked"}>
          <Check
            label="Include all files"
            {...ticks(shown)}
            disabled={!free.length}
            onChange={() => stageMany(free, !ticks(free.flatMap((r) => lists.get(r)!)).checked)}
          />
          {text ? `${shown.length.toLocaleString()} of ${plural(total, "changed file")}` : plural(total, "changed file")}
        </label>
        {!finding && (
          <button className="icon" aria-label="Filter files" title="Filter files" onClick={() => setFinder("filter")}>
            <Search />
          </button>
        )}
      </div>
      {!rows.length && <div className="empty">No changed file matches</div>}
      <Rows
        key={all ? "all" : repo.id}
        count={rows.length}
        height={28}
        className="list"
        memory={memory}
        place={(all ? "all:" + repos[0].id : repo.id) + ":files"}
        reveal={at}
        role="listbox"
        aria-label="Changed files"
        aria-multiselectable="true"
        aria-activedescendant={selected && `file-${repo.id}-${selected.name}`}
        tabIndex={0}
        onKeyDown={(e) => {
          const step = arrows[e.key];
          if (at < 0 || !selected) {
            // The filter may hide the file that was selected.
            const first = step === 1 && rows.find((row) => row.file);
            if (first) {
              e.preventDefault();
              choose(first.repo, first.file!.name, {});
            }
            return;
          }
          const locked = isLocked(repo);
          if (e.key === " " && !locked && !isConflict(selected)) {
            e.preventDefault();
            stage(repo, selected);
          } else if (e.key === "Enter") act.openEditor(repo, selected.name);
          else if (e.key === "Backspace" && (e.metaKey || e.ctrlKey) && !locked) {
            e.preventDefault();
            act.discard(repo, together(repo, selected));
          } else if (step && !e.shiftKey) {
            e.preventDefault();
            // Headings are stepped over.
            const next = rows[at + step]?.file ? rows[at + step] : rows[at + 2 * step];
            if (next?.file) choose(next.repo, next.file.name, {});
          } else listKeys(e, namesIn(repo), selected.name, (name, event, everything) => choose(repo, name, event, everything));
        }}
      >
        {(i) => {
          const { repo: r, file } = rows[i];
          if (!file)
            return (
              <div key={r.id} className="file heading" role="presentation">
                <span className={"tick" + (blocks(r) && !isLocked(r) ? " blocked" : "")}>
                  <Check
                    label={"Include everything in " + r.name}
                    {...ticks(lists.get(r)!)}
                    disabled={blocks(r)}
                    onChange={() => stageMany([r], !ticks(lists.get(r)!).checked)}
                  />
                </span>
                <button title={"Show only " + r.name} onClick={() => open(r.id)}>
                  <Avatar repo={r} size={16} />
                  <b>{r.name}</b>
                </button>
              </div>
            );
          return (
            <FileRow
              key={r.id + ":" + file.name}
              repo={r}
              file={file}
              find={text}
              on={r === repo && chosen.has(file.name)}
              disabled={isLocked(r)}
              onSelect={(e) => choose(r, file.name, e)}
              onMenu={(e) => menu(e, r, file)}
              stage={() => stage(r, file)}
            />
          );
        }}
      </Rows>
      {hidden > 0 && (
        <div className="hidden-files" role="status">
          {hidden === 1 ? "1 ticked file is" : `${hidden.toLocaleString()} ticked files are`} hidden by the filter and will be committed too.{" "}
          <button className="link" onClick={clear}>
            Show all
          </button>
        </div>
      )}
      {all ? (
        <CommitAll {...props} />
      ) : (
        !statusOf(repo).operation && (
          <CommitForm {...{ repo, repos, hidden, update, act, openMenu, client }} files={statusOf(repo).files} conflict={statusOf(repo).files.some(isConflict)} />
        )
      )}
    </>
  );
}

const zoneOf = (hint: Drop | null, hash: string) => (hint?.commit === hash ? " drop-" + hint.zone : "");

function CommitRow({
  repo,
  item,
  on,
  hint,
  onSelect,
  onMenu,
  chosen,
  movable,
}: Pick<Props, "repo" | "hint"> & {
  item: Commit;
  on: boolean;
  onSelect: (e: MouseEvent<HTMLElement>) => void;
  onMenu: (e: MouseEvent<HTMLElement>) => void;
  chosen: string[];
  movable: boolean;
}) {
  const unpushed = !!repo.status?.remotes.length && !!repo.log?.local.has(item.hash);
  useSettings();
  const data: DragData = { type: "commit", id: repo.id, hash: item.hash, hashes: chosen };
  return (
    <Dnd
      drag={movable ? { id: "commit:" + item.hash, data } : undefined}
      drop={{ id: "onto:" + item.hash, data, disabled: !movable }}
    >
      {({ ref, listeners }) => (
        <div
          ref={ref}
          {...listeners}
          role="option"
          aria-selected={on}
          className={"entry" + (on ? " on" : "") + zoneOf(hint, item.hash)}
          title={`${item.title}\n${item.author}, ${fullDate(item.time)}`}
          onClick={onSelect}
          onContextMenu={onMenu}
        >
          <Person name={item.author} email={item.email} />
          <span className="names">
            <span>{mark(item.title, repo.search.trim())}</span>
            <small>
              {mark(item.author, repo.search.trim())} · {showDate(item.time)}
            </small>
          </span>
          {item.tags.map((tag) => (
            <span key={tag} className="chip">
              {tag}
            </span>
          ))}
          {unpushed && <small className="unpushed">Not pushed</small>}
        </div>
      )}
    </Dnd>
  );
}

function Compare({ repo, act, update, pickBranch, client }: Pick<Props, "repo" | "act" | "update" | "pickBranch" | "client">) {
  const { compare } = repo;
  const [counts, setCounts] = useState<Comparison | null>(null);
  const ref = compare?.ref;
  useEffect(() => {
    setCounts(null);
    if (!ref) return;
    let active = true;
    client.git("compare", { id: repo.id, other: ref }).then(
      (found) => active && setCounts(found),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [repo.id, ref, repo.seen]);
  if (!compare)
    return (
      <button className="all compare" disabled={!repo.status || repo.status.unborn} onClick={() => pickBranch("compare")}>
        Compare with a branch…
      </button>
    );
  const side = (key: Compared["side"], label: string) => (
    <button
      role="tab"
      aria-selected={compare.side === key}
      onClick={() => update(repo.id, { compare: { ...compare, side: key }, log: null, hash: null, hashes: [] })}
    >
      {counts?.[key]} {label}
    </button>
  );
  return (
    <div className="comparing">
      <div className="all">
        <span className="names">
          <b title={compare.name}>{compare.name}</b>
        </span>
        <button className="icon" aria-label="Stop comparing" title="Stop comparing" onClick={() => act.compare(repo, null)}>
          <X />
        </button>
      </div>
      <div className="modes" role="tablist" aria-label={"Compared with " + compare.name}>
        {side("behind", "behind")}
        {side("ahead", "ahead")}
      </div>
    </div>
  );
}

// Looks through messages, authors and hashes once the typing pauses.
function CommitSearch({ search, find, finder, setFinder }: Pick<Props, "finder" | "setFinder"> & { search: string; find: (search: string) => void }) {
  const [text, setText] = useState(search);
  useEffect(() => {
    if (text === search) return;
    const timer = setTimeout(() => find(text), 180);
    return () => clearTimeout(timer);
  }, [text]);
  // The pane can clear the search, too.
  useEffect(() => {
    if (!search) setText("");
  }, [search]);
  return (
    <Find
      data-search=""
      label="Find commits"
      placeholder="Message, author or hash"
      value={text}
      change={setText}
      close={() => {
        setText("");
        if (search) find("");
        setFinder(null);
      }}
      focus={finder === "search"}
    />
  );
}

function SearchButton({ setFinder }: Pick<Props, "setFinder">) {
  return (
    <button className="icon" aria-label="Find commits" title="Find commits" onClick={() => setFinder("search")}>
      <Search />
    </button>
  );
}

// The histories of the whole project in one list. To change a commit, people open its repository.
function Timeline({ repo, repos, picked, act, update, updateShown, open, focus, openMenu, readMore, finder, setFinder, memory }: Props & { picked: Selection }) {
  const { search } = repo;
  const { entries, next, loading } = useMemo(() => timeline(repos), [repos]);
  const at = entries.findIndex((parts) => parts.some((p) => p.repo === repo && p.commit === picked.commit));
  function choose(parts: Part[]) {
    for (const { repo: r, commit } of parts) update(r.id, { hash: commit.hash, hashes: [commit.hash] });
    if (!parts.some((p) => p.repo === repo)) focus(parts[0].repo.id);
  }
  const finding = finder === "search" || !!search;
  return (
    <>
      {finding ? (
        <CommitSearch key="all" {...{ search, finder, setFinder }} find={(search) => updateShown({ search, hash: null, hashes: [] })} />
      ) : (
        <div className="all">
          <span className="names">Newest first</span>
          <SearchButton setFinder={setFinder} />
        </div>
      )}
      {entries.length ? (
        <Rows
          key={"all" + search}
          count={entries.length}
          height={46}
          className="list"
          memory={memory}
          place={`all:${repos[0].id}:history:${search}`}
          role="listbox"
          aria-label="Commits"
          tabIndex={0}
          reveal={at}
          onEnd={next === null ? undefined : () => readMore(next)}
          onKeyDown={(e) => {
            const to = entries[at + (arrows[e.key] ?? NaN)];
            if (!to) return;
            e.preventDefault();
            choose(to);
          }}
        >
          {(i) => {
            const parts = entries[i];
            const { commit } = parts[0];
            const names = parts.map((p) => p.repo.name).join(", ");
            return (
              <div
                key={parts[0].repo.id + commit.hash}
                role="option"
                aria-selected={i === at}
                className={"entry" + (i === at ? " on" : "")}
                title={`${commit.title}\n${commit.author}, ${fullDate(commit.time)}\n${names}`}
                onClick={() => choose(parts)}
                onContextMenu={(e) => {
                  choose(parts);
                  openMenu(e, [
                    ...parts.map(({ repo: r }) => ({ text: `Show in ${r.name}`, run: () => open(r.id) })),
                    null,
                    ...parts.map(({ repo: r, commit: c }) => ({
                      text: parts.length > 1 ? `Copy hash in ${r.name}` : "Copy hash",
                      run: () => act.copy(c.hash, short(c.hash)),
                    })),
                  ]);
                }}
              >
                <Person name={commit.author} email={commit.email} />
                <span className="names">
                  <span>{mark(commit.title, search.trim())}</span>
                  <small>
                    {mark(commit.author, search.trim())} · {showDate(commit.time)}
                  </small>
                </span>
                {parts.some((p) => p.repo.status?.remotes.length && p.repo.log?.local.has(p.commit.hash)) && <small className="unpushed">Not pushed</small>}
                <span className="places" aria-label={"In " + names}>
                  {parts.map((p) => (
                    <Avatar key={p.repo.id} repo={p.repo} size={14} />
                  ))}
                </span>
              </div>
            );
          }}
        </Rows>
      ) : (
        <div className="empty">{loading ? <span className="late">Loading…</span> : "No commits found"}</div>
      )}
    </>
  );
}

function History({
  repo,
  picked,
  act,
  update,
  openMenu,
  pickBranch,
  readMore,
  hint,
  client,
  memory,
  repos,
  setAll,
  finder,
  setFinder,
}: Props & { picked: Selection }) {
  const { id, log, compare, status, search, track } = repo;
  const commits = log?.commits ?? [];
  const hashes = useMemo(() => commits.map((c) => c.hash), [commits]);
  const chosen = new Set(picked.commits?.map((c) => c.hash));
  const focus = picked.commit?.hash;
  const locked = isBusy(repo) || !!status?.operation;
  // Only a plain list of the current branch can be rearranged. In any other one,
  // neighbours in the list are no neighbours in the history.
  const plain = !compare && !search && !track;
  const gaps = !!(search || track);
  const movable = plain && !locked && !client.sample;
  const choose = (hash: string, event: Keys, everything?: string[]) =>
    update(id, { hash, hashes: gaps ? [hash] : (everything ?? select(hashes, repo.hashes, focus, hash, event)) });
  function menu(e: MouseEvent<HTMLElement>, item: Commit) {
    const inside = chosen.has(item.hash);
    if (!inside) choose(item.hash, {});
    const group = inside ? picked.commits! : [item];
    const at = commits.indexOf(item);
    const { remote } = tracking(repo);
    if (group.length > 1)
      return openMenu(e, [
        { text: `Copy ${group.length} commits to a branch…`, off: locked, run: () => pickBranch("cherryPick", group) },
        { text: `Squash ${group.length} commits…`, off: !movable || group.some((c) => c.parents > 1), run: () => act.squash(repo, group, group.at(-1)!) },
        null,
        { text: "Copy hashes", run: () => act.copy(group.map((c) => c.hash).join("\n"), "the hashes") },
      ]);
    openMenu(e, [
      plain && at === 0 && { text: "Undo commit", off: locked || status?.last?.hash !== item.hash, run: () => act.undoCommit(repo) },
      plain && at === 0 && { text: "Amend commit…", off: locked, run: () => act.amend(repo) },
      { text: "Revert changes in a new commit", off: locked || compare?.side === "behind", run: () => act.revert(repo, item) },
      plain && { text: "Reset to this commit…", off: locked || at === 0, run: () => act.reset(repo, item) },
      { text: "Check out this commit…", off: locked, run: () => act.checkout(repo, item) },
      null,
      { text: "Create branch from here…", off: locked, run: () => act.newBranch(repo, item) },
      { text: "Copy commit to a branch…", off: locked, run: () => pickBranch("cherryPick", [item]) },
      plain && { text: "Squash into the commit below…", off: !movable || !commits[at + 1] || item.parents > 1, run: () => act.squash(repo, [item], commits[at + 1]) },
      plain && { text: "Move up", off: !movable || at === 0, run: () => act.reorder(repo, [item], commits[at - 1]) },
      plain && { text: "Move down", off: !movable || !commits[at + 1] || (!commits[at + 2] && log?.more), run: () => act.reorder(repo, [item], commits[at + 2]) },
      null,
      { text: "Create tag…", off: locked, run: () => act.tag(repo, item) },
      item.tags.length > 0 && {
        text: "Tags",
        items: item.tags.flatMap((tag) => [
          { text: "Copy " + tag, run: () => act.copy(tag, tag) },
          { text: "Push " + tag, off: !remote || locked, run: () => act.pushTag(repo, tag) },
          { text: `Delete ${tag}…`, danger: true, off: locked, run: () => act.deleteTag(repo, tag) },
        ]),
      },
      null,
      { text: "Copy hash", run: () => act.copy(item.hash, short(item.hash)) },
      { text: "View on the web", off: !webAddress(repo), run: () => act.browse(repo, { commit: item.hash }) },
    ]);
  }
  return (
    <>
      {track ? (
        <div className="all">
          <span className="names">
            <b title={track}>History of {nameOf(track)}</b>
          </span>
          <button className="icon" aria-label="Show all commits" title="Show all commits" onClick={() => act.trackFile(repo, null)}>
            <X />
          </button>
        </div>
      ) : (
        <>
          {(finder === "search" || search) && (
            <CommitSearch key={id} {...{ search, finder, setFinder }} find={(search) => update(id, { search, hash: null, hashes: [] })} />
          )}
          <div className="history-tools">
            <Compare {...{ repo, act, update, pickBranch, client }} />
            {finder !== "search" && !search && !compare && <SearchButton setFinder={setFinder} />}
          </div>
        </>
      )}
      {commits.length ? (
        <Rows
          key={id + (compare?.ref ?? "") + (compare?.side ?? "") + search + track}
          count={commits.length}
          height={46}
          className="list"
          memory={memory}
          place={id + ":history:" + (compare ? compare.ref + compare.side : "") + search + (track ?? "")}
          role="listbox"
          aria-label="Commits"
          aria-multiselectable="true"
          tabIndex={0}
          reveal={picked.commit ? commits.indexOf(picked.commit) : -1}
          onEnd={log?.more ? () => readMore(id) : undefined}
          onKeyDown={(e) => {
            if (e.code !== "KeyM" && focus) listKeys(e, hashes, focus, choose);
          }}
        >
          {(i) => {
            const item = commits[i];
            return (
              <CommitRow
                key={item.hash}
                {...{ repo, item, hint, movable }}
                on={chosen.has(item.hash)}
                chosen={chosen.has(item.hash) ? [...chosen] : [item.hash]}
                onSelect={(e) => choose(item.hash, e)}
                onMenu={(e) => menu(e, item)}
              />
            );
          }}
        </Rows>
      ) : (
        <div className="empty">{brief(picked)}</div>
      )}
      {search && !track && repos.length > 1 && (
        <button className="search-all" onClick={() => setAll(true)}>
          Search all repositories
        </button>
      )}
      {compare?.side === "behind" && commits.length > 0 && (
        <div className="commit">
          <button className="primary" disabled={locked} onClick={() => act.mergeNamed(repo, compare)}>
            <span>
              Bring into {status?.branch}…
            </span>
          </button>
        </div>
      )}
    </>
  );
}

function Stashes({
  repo,
  picked,
  act,
  update,
  openMenu,
  memory,
}: Pick<Props, "repo" | "act" | "update" | "openMenu" | "memory"> & { picked: Selection }) {
  const { id, stashes } = repo;
  if (!stashes?.length) return <div className="empty">{brief(picked)}</div>;
  const at = picked.stash ? stashes.indexOf(picked.stash) : -1;
  return (
    <>
      <div className="all">
        {plural(stashes.length, "stash").replace("stashs", "stashes")}
        <span className="grow" />
        <button className="icon" aria-label="Back to changes" title="Back to changes" onClick={() => update(id, { tab: "changes" })}>
          <X />
        </button>
      </div>
      <Rows
        count={stashes.length}
        height={46}
        className="list"
        memory={memory}
        place={id + ":stashes"}
        role="listbox"
        aria-label="Stashes"
        tabIndex={0}
        reveal={at}
        onKeyDown={(e) => {
          const next = stashes[at + (arrows[e.key] ?? NaN)];
          if (next) {
            e.preventDefault();
            update(id, { stash: next.hash });
          }
        }}
      >
        {(i) => {
          const item = stashes[i];
          const [, branch, title] = /^(?:WIP on|On) ([^:]+): (.*)$/.exec(item.title) ?? [null, "", item.title];
          return (
            <div
              key={item.hash}
              role="option"
              aria-selected={i === at}
              className={"entry" + (i === at ? " on" : "")}
              title={item.title}
              onClick={() => update(id, { stash: item.hash })}
              onContextMenu={(e) =>
                openMenu(e, [
                  { text: "Restore stash", off: isBusy(repo), run: () => act.restoreStash(repo, item) },
                  { text: "Discard stash", danger: true, off: isBusy(repo), run: () => act.dropStash(repo, item) },
                ])
              }
            >
              <span className="names">
                <span>{title}</span>
                <small>
                  {branch && branch + " · "}
                  {showDate(item.time)}
                </small>
              </span>
            </div>
          );
        }}
      </Rows>
    </>
  );
}

// The pane says the rest, so a long error is not shown twice.
const brief = ({ empty, why }: Selection): ReactNode =>
  why === "error" ? "Can’t read this repository" : why === "log" ? "Can’t read the history" : (empty ?? <span className="late">Loading…</span>);

// What the side column highlights and the repository's pane displays.
export function selection(repo: Repo): Selection {
  const { status, error, log, compare, search, track } = repo;
  if (repo.tab === "history") {
    if (status?.unborn) return { empty: "No commits yet", why: "unborn" };
    if (log?.error) return { empty: log.error, why: "log" };
    if (!log) return { empty: null };
    const commit = log.commits.find((c) => c.hash === repo.hash) ?? log.commits[0];
    if (!commit)
      return {
        why: search ? "search" : track ? "track" : compare ? "even" : "unborn",
        empty:
          search || track
            ? "No commits found"
            : compare
              ? compare.side === "behind"
                ? `Nothing new on ${compare.name}`
                : `Everything is on ${compare.name}`
              : "No commits yet",
      };
    const chosen = new Set(repo.hashes);
    const commits = log.commits.filter((c) => chosen.has(c.hash));
    return { commit, commits: commits.length > 1 && commits.includes(commit) ? commits : [commit] };
  }
  if (repo.tab === "stash") {
    if (!repo.stashes) return { empty: null };
    const stash = repo.stashes.find((s) => s.hash === repo.stash) ?? repo.stashes[0];
    return stash ? { stash } : { empty: "No stashes", why: "stash" };
  }
  if (error) return { empty: error, why: "error" };
  if (!status) return { empty: null };
  const { files } = status;
  const text = repo.filter?.trim().toLowerCase();
  const shown = text ? files.filter((f) => f.name.toLowerCase().includes(text)) : files;
  const file = shown.find((f) => f.name === repo.file) ?? shown[0];
  if (file) return { files, file, empty: null };
  return files.length ? { files, empty: "No files match", why: "filter" } : { files, empty: "No local changes", why: "clean" };
}

export const useSelection = (repo: Repo) => {
  const { tab, status, error, file, filter, log, hash, hashes, compare, search, track, stashes, stash } = repo;
  return useMemo(
    () => selection(repo),
    [tab, status, error, file, filter, log, hash, hashes, compare, search, track, stashes, stash],
  );
};

export default function Side(props: Props) {
  const { repos, repo, visible, open, beside, all, setAll, showTab, update, act, openMenu, repoMenu } = props;
  const { tab, status } = repo;
  const picked = useSelection(repo);
  const changed = all ? repos.some((r) => r.status?.files.length) : !!picked.files?.length;
  return (
    <aside className="side">
      {repos.length > 1 && (
        <RepoList {...{ repos, visible, open, beside, all, setAll, openMenu, repoMenu }} current={repo.id} />
      )}
      <div className="tabs" role="tablist" aria-label="View">
        {(["changes", "history"] as const).map((name) => (
          <button key={name} role="tab" aria-selected={(tab === "history") === (name === "history")} onClick={() => showTab(name)}>
            {name === "changes" ? "Changes" : "History"}
          </button>
        ))}
      </div>
      {tab === "history" ? (
        all ? <Timeline {...props} picked={picked} /> : <History {...props} picked={picked} />
      ) : tab === "stash" ? (
        <Stashes {...props} picked={picked} />
      ) : (
        <>
          {changed ? (
            <Changes {...props} selected={picked.file} />
          ) : (
            <>
              <div className="empty">
                {repo.failure && !repo.amend && !all && <p role="alert">{repo.failure.text}</p>}
                {all ? "No local changes" : brief(picked)}
              </div>
              {/* Without changes, amending edits the message. */}
              {repo.amend && status && !all && <CommitForm {...props} files={[]} hidden={0} />}
            </>
          )}
          {!all && status?.operation && <Operation repo={repo} act={act} />}
          {!all && !!status?.stashes && (
            <button className="stash-row" onClick={() => update(repo.id, { tab: "stash", stash: null })}>
              <Archive />
              {status.stashes === 1 ? "1 stash" : `${status.stashes} stashes`}
            </button>
          )}
          {!all && status?.last && !status.operation && !repo.amend && <LastCommit repo={repo} act={act} />}
        </>
      )}
    </aside>
  );
}
