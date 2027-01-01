import { type ReactNode, useEffect, useState } from "react";
import { Columns2, X } from "lucide-react";
import Avatar from "../ui/Avatar";
import Empty from "../ui/Empty";
import Vacant from "./Vacant";
import { FileName, Kind, Path } from "../ui/File";
import Rows from "../ui/Rows";
import { Loading, Steady } from "../ui/Steady";
import { Dnd } from "../app/dnd";
import { Benchmark } from "./benchmark";
import ConflictView from "./ConflictView";
import DiffView, { DiffOptions } from "./DiffView";
import { targetOf } from "../app/actions";
import { useSelection } from "../data/selection";
import { isBusy, isConflict, isLocked, nameOf, plural, problem, short } from "../data/repo";
import { editorName, fullDate, getSettings, useEditorName } from "../data/settings";
import type { Change, Details, Side, Status, Touched } from "../data/api";
import type { Part } from "../data/together";
import type { Parsed } from "./model";
import type { Act, Client, Commit, Memory, OpenMenu, Repo, Update } from "../types";

interface Shared {
  client: Client;
  repo: Repo;
  /** Draws the header of the pane around its content. */
  head: (content: ReactNode, options?: ReactNode) => ReactNode;
  act: Act;
  update: Update;
  openMenu: OpenMenu;
  memory: Memory;
}
type OpenInside = ((repo: Repo, file: string) => void) | null;
/** Stashes have no more than their files. */
type FileList = Pick<Details, "files"> & Partial<Details>;

const Counts = ({ adds = 0, dels = 0 }: { adds?: number; dels?: number }) => (
  <>
    {adds > 0 && <span className="plus">+{adds.toLocaleString()}</span>}
    {dels > 0 && <span className="minus">−{dels.toLocaleString()}</span>}
  </>
);

// The two sides of a conflict have different names in every operation.
function sidesOf({ operation, branch }: Status): [ours: string, theirs: string] {
  if (operation?.kind === "rebase") return [operation.name, operation.branch ?? "your commit"];
  const other = /'([^']+)'/.exec(operation?.name ?? "")?.[1];
  return [branch, operation?.kind === "merge" && other ? other : "the other side"];
}

function Conflict({ repo, file, act }: { repo: Repo; file: Change; act: Act }) {
  const [ours, theirs] = sidesOf(repo.status!);
  const locked = isLocked(repo);
  const editor = useEditorName();
  const marked = file.conflicts;
  const take = (side: Side) => act.resolve(repo, [file.name], side);
  const { lacking } = file;
  if (lacking) {
    const [without, other] = lacking === "ours" ? [ours, theirs] : [theirs, ours];
    return (
      <div className="conflict">
        <p>
          <strong>This file does not exist on {without}.</strong> On {other} it was changed or added. Keep it, or leave it out?
        </p>
        <div className="buttons">
          <button className="plain" disabled={locked} onClick={() => act.openEditor(repo, file.name)}>
            Open in {editor}
          </button>
          <button className="plain" disabled={locked} onClick={() => take(lacking)}>
            Leave the file out
          </button>
          <button className="plain" disabled={locked} onClick={() => take(lacking === "ours" ? "theirs" : "ours")}>
            Keep the file from {other}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="conflict">
      <p>
        <strong>Both sides changed this file.</strong>{" "}
        {marked
          ? `${plural(marked, "place")} to decide. Edit the file, or take one side as a whole.`
          : marked === 0
            ? "No conflict markers are left in the file."
            : "Take one side, or change the file yourself and mark it as resolved."}
      </p>
      <div className="buttons">
        <button className="plain" disabled={locked} onClick={() => act.openEditor(repo, file.name)}>
          Open in {editor}
        </button>
        <button className="plain" disabled={locked} onClick={() => take("ours")}>
          Use {ours}
        </button>
        <button className="plain" disabled={locked} onClick={() => take("theirs")}>
          Use {theirs}
        </button>
        <button className="plain" disabled={locked || !!marked} onClick={() => take("done")}>
          Mark as resolved
        </button>
      </div>
    </div>
  );
}

function Working({
  client,
  repo,
  file,
  head,
  act,
  update,
  openMenu,
  openInside,
  memory,
}: Shared & { file: Change; openInside: OpenInside }) {
  const [parsed, setParsed] = useState<Parsed>();
  const [whole, setWhole] = useState(false);
  const conflict = isConflict(file);
  const setFinding = (finding: string | null) => update(repo.id, { finding });
  const selectable = !conflict && !file.from && !file.sub && file.code !== "T" && !file.name.endsWith("/");
  const deep = file.name.endsWith("/");
  const diff = (
    <DiffView
      client={client}
      id={repo.id}
      name={file.name}
      generation={repo.seen}
      source={{
        key: repo.id + ":" + file.name,
        load: (view) =>
          client.git("diff", { id: repo.id, file: targetOf(file), unborn: repo.status!.unborn, view }),
      }}
      lines={
        selectable && {
          locked: isLocked(repo),
          stage: (lines, every, tag, view) => act.stageLines(repo, file, lines, every, tag, view),
          discard:
            file.code === "M"
              ? (what, lines, tag, view) => act.discardLines(repo, file, what, lines, tag, view)
              : null,
        }
      }
      pictures={{
        before: file.code !== "?" && file.code !== "A" && { at: "HEAD", file: file.from ?? file.name },
        after: file.code !== "D" && { at: null, file: file.name },
      }}
      openInside={file.sub && openInside ? () => openInside(repo, file.name) : null}
      launch={file.code !== "D" && (() => act.launch(repo, file.name))}
      finding={repo.finding}
      onRead={setParsed}
      {...{ setFinding, whole, memory, openMenu }}
    />
  );
  const undecided = (
    <>
      <Conflict {...{ repo, file, act }} />
      {diff}
    </>
  );
  return (
    <>
      {head(
        <>
          <Path name={file.name} />
          {!conflict && <Counts {...parsed} />}
        </>,
        <DiffOptions openMenu={openMenu} find={() => setFinding("")} whole={whole} setWhole={setWhole} />,
      )}
      {import.meta.env.VITE_RELAY_BENCH === "1" && (
        <Benchmark file={file.name} lines={parsed?.count} update={(changes) => update(repo.id, changes)} />
      )}
      {deep ? (
        <Empty
          art="nested"
          title="A repository inside this one"
          actions={
            !client.sample && (
              <button className="plain" onClick={() => act.reveal(repo, file.name)}>
                Show in folder
              </button>
            )
          }
        >
          {nameOf(file.name.slice(0, -1))} has a Git history of its own, so its files are not shown here.
        </Empty>
      ) : conflict && file.lacking ? (
        undecided
      ) : conflict ? (
        <ConflictView {...{ client, repo, file, act, memory, openMenu }} sides={sidesOf(repo.status!)} fallback={undecided} />
      ) : (
        diff
      )}
    </>
  );
}

function useFiles(client: Client, key: string, load: () => Promise<FileList>) {
  const [state, setState] = useState<{ key: string; value?: FileList; error?: string }>(() => ({ key, value: client.cache.get(key) }));
  useEffect(() => {
    let active = true;
    const known = client.cache.get<FileList>(key);
    if (known) return setState({ key, value: known });
    load().then(
      (value) => {
        client.cache.put(key, value, 0, 200 + value.files.length * 150);
        if (active) setState({ key, value });
      },
      (e) => active && setState({ key, error: problem(e).text }),
    );
    return () => {
      active = false;
    };
  }, [key]);
  return state;
}

function TouchedFile({ client, repo, file, update, openMenu, memory, whole }: Pick<Shared, "client" | "repo" | "update" | "openMenu" | "memory"> & { file: Touched; whole: boolean }) {
  const [parsed, setParsed] = useState<Parsed>();
  return (
    <>
      <div className="files-name">
        <Path name={file.name} />
        <Counts {...parsed} />
      </div>
      <DiffView
        client={client}
        id={repo.id}
        name={file.name}
        source={{
          key: `${repo.id}:${file.base}:${file.to}:${file.name}`,
          load: (view) => client.git("between", { id: repo.id, base: file.base, to: file.to, file: targetOf(file), view }),
        }}
        pictures={{
          before: file.code !== "A" && { at: file.base, file: file.from ?? file.name },
          after: file.code !== "D" && { at: file.to, file: file.name },
        }}
        finding={repo.finding}
        setFinding={(finding) => update(repo.id, { finding })}
        onRead={setParsed}
        {...{ whole, memory, openMenu }}
      />
    </>
  );
}

// The files of a commit, of several commits or of a stash, and the diff of one of them.
function Files({
  client,
  repo,
  id,
  focus,
  title,
  load,
  about,
  head,
  act,
  update,
  openMenu,
  memory,
}: Shared & {
  /** Names this list of files in the cache. */
  id: string;
  focus?: string;
  title: string;
  load: () => Promise<FileList>;
  about?: (value: FileList) => ReactNode;
}) {
  const { value, error } = useFiles(client, id, load);
  const [name, setName] = useState(() => focus ?? memory.files.get(id));
  const [whole, setWhole] = useState(false);
  const files = value?.files ?? [];
  const few = files.length <= FEW;
  const at = Math.max(0, files.findIndex((f) => f.name === name));
  const file: Touched | undefined = files[at];
  const setFinding = (finding: string | null) => update(repo.id, { finding });
  const choose = (file: Touched) => {
    memory.files.set(id, file.name);
    setName(file.name);
  };
  const adds = files.reduce((n, f) => n + (f.adds ?? 0), 0);
  const dels = files.reduce((n, f) => n + (f.dels ?? 0), 0);
  return (
    <>
      {head(
        <>
          <span className="path" title={title}>
            <span>{title}</span>
          </span>
          <Counts adds={adds} dels={dels} />
        </>,
        file && <DiffOptions openMenu={openMenu} find={() => setFinding("")} whole={whole} setWhole={setWhole} />,
      )}
      <div className="files-view">
        {value && about?.(value)}
        {error ? (
          <Empty art="lost" title="Can’t read these files">
            {error}
          </Empty>
        ) : value && !file ? (
          <Empty art="blank" title="No files changed">
            There is only a message here.
          </Empty>
        ) : !value ? (
          <Loading />
        ) : (
          <div className={"files-body" + (few ? " few" : "")}>
            <Rows
              count={files.length}
              height={26}
              className="list touched"
              place={id + ":list"}
              memory={memory}
              reveal={at}
              role="listbox"
              aria-label="Files in this commit"
              tabIndex={0}
              onKeyDown={(e) => {
                const next = files[at + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : NaN)];
                if (!next) return;
                e.preventDefault();
                choose(next);
              }}
            >
              {(i) => {
                const f = files[i];
                return (
                  <div
                    key={f.name}
                    role="option"
                    aria-selected={i === at}
                    className={"file" + (i === at ? " on" : "")}
                    title={f.from ? `${f.from} → ${f.name}` : f.name}
                    onClick={() => choose(f)}
                    onContextMenu={(e) =>
                      openMenu(e, [
                        { text: "Show its history", run: () => act.trackFile(repo, f.name) },
                        { text: `Open in ${editorName()}`, run: () => act.openEditor(repo, f.name) },
                        { text: "Show in folder", run: () => act.reveal(repo, f.name) },
                        { text: "Copy path in repository", run: () => act.copy(f.name, "the path") },
                      ])
                    }
                  >
                    <FileName name={f.name} />
                    {few && f.adds != null && <Counts adds={f.adds} dels={f.dels ?? 0} />}
                    <Kind code={f.code} />
                  </div>
                );
              }}
            </Rows>
            <section className="files-diff" aria-label={file.name}>
              <Steady id={`${file.base}:${file.to}:${file.name}`}>
                <TouchedFile {...{ client, repo, file, update, openMenu, memory, whole }} />
              </Steady>
            </section>
          </div>
        )}
      </div>
    </>
  );
}

/** Up to this many files stand above their diff, which then has the full width. */
const FEW = 4;

function About({ repo, commit, details, act, others, jump }: { repo: Repo; commit: Commit; details: Details; act: Act; others: Part[]; jump: (part: Part) => void }) {
  const body = details.message.split("\n").slice(1).join("\n").trim();
  return (
    <div className="about">
      {body && <p className="message">{body}</p>}
      <small>
        <span title={commit.email}>{commit.author}</span>
        {details.committer !== commit.author && details.committer !== "GitHub" && (
          <span title={details.email}>committed by {details.committer}</span>
        )}
        <span>{fullDate(commit.time)}</span>
        <button title="Copy hash" onClick={() => act.copy(commit.hash, short(commit.hash))}>
          {short(commit.hash)}
        </button>
        {commit.parents > 1 && <span>Merge commit</span>}
        {commit.tags.map((tag) => (
          <span key={tag} className="chip">
            {tag}
          </span>
        ))}
      </small>
      {others.length > 0 && (
        <div className="also" role="group" aria-label="Repositories with this change">
          <span className="chosen">
            <Avatar repo={repo} size={14} />
            {repo.name}
          </span>
          {others.map((part) => (
            <button key={part.repo.id} title={"Show the part in " + part.repo.name} onClick={() => jump(part)}>
              <Avatar repo={part.repo} size={14} />
              {part.repo.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Range({ commits, all }: { commits: Commit[]; all: Commit[] }) {
  const oldest = commits.at(-1)!;
  const span = all.indexOf(oldest) - all.indexOf(commits[0]) + 1;
  return (
    <div className="about">
      <small>
        <span>
          From “{oldest.title}” to “{commits[0].title}”
        </span>
        {span > commits.length && <span>Includes {plural(span - commits.length, "commit")} in between</span>}
      </small>
    </div>
  );
}

export default function DiffPane({
  client,
  repo,
  split,
  all,
  group,
  beside,
  others,
  jump,
  active,
  focus,
  close,
  act,
  update,
  openMenu,
  openInside,
  relocate,
  memory,
}: Omit<Shared, "head"> & {
  /** More than one pane is open. */
  split: boolean;
  /** All repositories are listed together. */
  all: boolean;
  group: Repo[];
  beside: (id: number) => void;
  /** The same change in other repositories. */
  others: (commit: Commit) => Part[];
  jump: (part: Part) => void;
  active: boolean;
  focus: () => void;
  close: () => void;
  openInside: OpenInside;
  relocate: (repo: Repo) => void;
}) {
  const picked = useSelection(repo);
  const head = (content: ReactNode, options?: ReactNode) => (
    <Dnd
      drag={split ? { id: "pane:" + repo.id, data: { type: "repo", id: repo.id } } : undefined}
      drop={split ? undefined : { id: "head:" + repo.id, disabled: true }}
    >
      {({ ref, listeners }) => (
        <header className={"head" + (split ? " movable" : "")} ref={ref} {...listeners}>
          {(split || all) && <Avatar repo={repo} size={22} />}
          {(split || all) && <strong>{repo.name}</strong>}
          {content}
          {options}
          {!split && group.length > 1 && (
            <button
              className="icon"
              aria-label="Open another repository beside"
              title="Open another repository beside"
              onClick={(e) => openMenu(e, group.filter((r) => r !== repo).map((r) => ({ text: r.name, run: () => beside(r.id) })))}
            >
              <Columns2 />
            </button>
          )}
          {split && (
            <button className="icon" aria-label={"Close " + repo.name} title="Close pane" onClick={close}>
              <X />
            </button>
          )}
        </header>
      )}
    </Dnd>
  );
  // With one repository chosen, what is ticked in the other panes stays behind.
  const apart = split && !active && !all;
  const shared = { client, repo, head, act, update, openMenu, memory };
  const { file, commit, commits = [], stash } = picked;
  let content: ReactNode;
  // Names what the pane shows.
  let place = `${repo.id}:${repo.tab}:${picked.why ?? ""}`;
  if (file && repo.tab === "changes") {
    place = `${repo.id}:file:${file.name}`;
    content = <Working key={place} {...{ file, openInside }} {...shared} />;
  } else if (commit) {
    const from = commits.length > 1 ? commits.at(-1)!.hash : null;
    const to = commits[0].hash;
    const id = `${repo.id}:commit:${from}:${to}`;
    place = id + ":" + (commit.file ?? "");
    content = (
      <Files
        key={place}
        id={id}
        focus={commit.file}
        title={from ? plural(commits.length, "commit") : commit.title}
        load={() => client.git("details", { id: repo.id, from, to })}
        about={(details) =>
          from ? <Range commits={commits} all={repo.log!.commits} /> : <About {...{ repo, commit, act, jump }} others={others(commit)} details={details as Details} />
        }
        {...shared}
      />
    );
  } else if (stash) {
    const id = `${repo.id}:stash:${stash.hash}`;
    place = id;
    const locked = isBusy(repo);
    content = (
      <Files
        key={id}
        id={id}
        // Git puts the branch in front of the message.
        title={stash.title.replace(/^On [^:]+: /, "")}
        load={async () => ({
          files: await client.git("stashFiles", { id: repo.id, base: stash.base, hash: stash.hash, new: stash.new }),
        })}
        about={() => (
          <div className="about with-buttons">
            <small>
              <span>Stashed {fullDate(stash.time)}</span>
            </small>
            <button className="plain" disabled={locked} onClick={() => act.dropStash(repo, stash)}>
              {getSettings().silent.dropStash ? "Discard" : "Discard…"}
            </button>
            <button className="plain" disabled={locked} onClick={() => act.restoreStash(repo, stash)}>
              Restore
            </button>
          </div>
        )}
        {...shared}
      />
    );
  } else
    content = (
      <>
        {head(
          <>
            {!split && !all && <Avatar repo={repo} size={22} />}
            {!split && !all && <strong>{repo.name}</strong>}
            <span className="path" />
          </>,
        )}
        {picked.why ? (
          <Vacant {...{ repo, act, update, relocate }} why={picked.why} text={picked.empty} sample={client.sample} all={all} clear={(what) => (all ? group : [repo]).forEach((r) => update(r.id, { [what]: "" }))} />
        ) : (
          <Loading />
        )}
      </>
    );
  return (
    <section
      className={"pane" + (active ? " active" : "") + (apart ? " apart" : "")}
      aria-label={repo.name}
      onPointerDown={focus}
      onFocus={focus}
    >
      <Steady id={place}>{content}</Steady>
    </section>
  );
}
