import { useMemo } from "react";
import { Columns2 } from "lucide-react";
import Rows from "./Rows";
import { Dnd } from "./dnd";
import { branchOf, changedFiles, kindOf, plural, tracking } from "./repo";

function Check({ label, checked, mixed, disabled, onChange }) {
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

export function Meta({ changes = 0, ahead = 0, behind = 0 }) {
  return (
    <span className="meta">
      {behind > 0 && (
        <span title={plural(behind, "commit") + " to pull"}>↓{behind}</span>
      )}
      {ahead > 0 && (
        <span title={plural(ahead, "commit") + " to push"}>↑{ahead}</span>
      )}
      {changes > 0 && (
        <b title={plural(changes, "changed file")}>{changes}</b>
      )}
    </span>
  );
}

function RepoList({ repos, current, visible, open, beside }) {
  return (
    <div className="repos" role="group" aria-label="Repositories">
      {repos.map((repo, i) => {
        const { ahead, behind } = tracking(repo);
        const branch = branchOf(repo);
        return (
          <Dnd
            key={repo.id}
            drag={{ id: "repo:" + repo.id, data: { id: repo.id } }}
          >
            {({ ref, listeners, describedBy }) => (
              <div
                className={
                  "repo" +
                  (repo.id === current ? " on" : "") +
                  (visible.length > 1 && visible.includes(repo.id)
                    ? " shown"
                    : "")
                }
                data-repo={repo.id}
              >
                <button
                  ref={ref}
                  {...listeners}
                  aria-describedby={describedBy}
                  aria-current={repo.id === current ? "true" : undefined}
                  title={repo.path + "\n" + branch}
                  onClick={(e) => (e.shiftKey ? beside : open)(repo.id)}
                >
                  <span className="names">
                    <b>{repo.name}</b>
                    <small className="branch">{branch}</small>
                  </span>
                  <Meta
                    changes={repo.status?.count}
                    ahead={ahead}
                    behind={behind}
                  />
                  {i < 9 && <kbd>⌘{i + 1}</kbd>}
                </button>
                {!visible.includes(repo.id) && (
                  <button
                    className="beside"
                    aria-label={`Open ${repo.name} beside`}
                    title="Open beside"
                    onClick={() => beside(repo.id)}
                  >
                    <Columns2 />
                  </button>
                )}
              </div>
            )}
          </Dnd>
        );
      })}
    </div>
  );
}

function FileRow({ file, on, disabled, select, stage }) {
  const cut = file.name.lastIndexOf("/", file.name.length - 2) + 1;
  const kind = kindOf(file.code);
  return (
    <div
      id={"file-" + file.name}
      role="option"
      aria-selected={on}
      className={"file" + (on ? " on" : "")}
      title={file.name}
      onClick={select}
    >
      <span onClick={(e) => e.stopPropagation()} className="tick">
        <Check
          label={"Include " + file.name}
          checked={file.staged && !file.unstaged}
          mixed={file.staged && file.unstaged}
          disabled={disabled || file.code === "Conflict"}
          onChange={stage}
        />
      </span>
      <span className="path">
        <i>{file.name.slice(0, cut)}</i>
        <span>{file.name.slice(cut)}</span>
      </span>
      {kind === "Conflict" ? (
        <em>Conflict</em>
      ) : (
        <span className={"dot " + kind.toLowerCase()} title={kind}>
          <span className="hidden-label">{kind}</span>
        </span>
      )}
    </div>
  );
}

function Changes({ repo, selected, files, update, write, client, memory }) {
  const { id, status } = repo;
  const locked = repo.busy || repo.syncing === "pull" || repo.rev !== repo.seen;
  const staged = files.filter((f) => f.staged);
  const all = staged.length === files.length && !files.some((f) => f.unstaged);
  const conflict = files.some((f) => f.code === "Conflict");
  const ready =
    !locked && !conflict && staged.length > 0 && !!repo.summary.trim();
  const index = files.indexOf(selected);
  const stage = (file) =>
    write(id, () => client.stage(id, file.name, file.unstaged), {
      file: file.name,
    });
  function commit(e) {
    e.preventDefault();
    if (!ready) return;
    const message = [repo.summary.trim(), repo.body.trim()]
      .filter(Boolean)
      .join("\n\n");
    write(
      id,
      () =>
        client.commit(
          id,
          message,
          status.files.filter((f) => f.staged).map((f) => f.name),
        ),
      { summary: "", body: "", hash: null },
    );
  }
  return (
    <>
      <label className="all">
        <Check
          label="Include all files"
          checked={all}
          mixed={staged.length > 0 && !all}
          disabled={locked || conflict}
          onChange={() => write(id, () => client.stageAll(id, !all))}
        />
        {plural(files.length, "changed file")}
      </label>
      <Rows
        key={id}
        items={files}
        height={28}
        className="list"
        memory={memory}
        place={id + ":files"}
        reveal={index}
        role="listbox"
        aria-label="Changed files"
        aria-activedescendant={"file-" + selected.name}
        tabIndex={0}
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (step) {
            e.preventDefault();
            const next = files[index + step];
            if (next) update(id, { file: next.name });
          } else if (e.key === " " && !locked && selected.code !== "Conflict") {
            e.preventDefault();
            stage(selected);
          }
        }}
      >
        {(file) => (
          <FileRow
            key={file.name}
            file={file}
            on={file === selected}
            disabled={locked}
            select={() => update(id, { file: file.name })}
            stage={() => stage(file)}
          />
        )}
      </Rows>
      <form
        className={"commit" + (repo.summary || repo.body ? " open" : "")}
        onSubmit={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit(e);
        }}
      >
        {repo.failure && <div role="alert">{repo.failure}</div>}
        <input
          aria-label={repo.name + " summary"}
          placeholder="Summary"
          value={repo.summary}
          onChange={(e) => update(id, { summary: e.target.value })}
        />
        <textarea
          rows={3}
          aria-label={repo.name + " description"}
          placeholder="Description"
          value={repo.body}
          onChange={(e) => update(id, { body: e.target.value })}
        />
        <button className="primary" disabled={!ready}>
          <span>
            {conflict
              ? "Resolve conflicts to commit"
              : staged.length
                ? `Commit ${plural(staged.length, "file")} to ${status.branch}`
                : "Select files to commit"}
          </span>
        </button>
      </form>
    </>
  );
}

function History({ repo, selected, update, memory }) {
  const { id, commits } = repo;
  return (
    <Rows
      key={id}
      items={commits}
      height={46}
      className="list"
      memory={memory}
      place={id + ":history"}
      role="listbox"
      aria-label="Commits"
      tabIndex={0}
      reveal={commits.indexOf(selected)}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const next = commits[commits.indexOf(selected) + step];
        if (next) update(id, { hash: next.hash });
      }}
    >
      {(item) => (
        <div
          key={item.hash}
          role="option"
          aria-selected={item === selected}
          className={"entry" + (item === selected ? " on" : "")}
          title={item.title}
          onClick={() => update(id, { hash: item.hash })}
        >
          <span>{item.title}</span>
          <small>{item.time}</small>
        </div>
      )}
    </Rows>
  );
}

// What the side column highlights and the repository's pane displays.
export function selection(repo) {
  if (repo.tab === "history") {
    if (repo.status?.unborn) return { empty: "No commits yet" };
    if (repo.historyError) return { empty: repo.historyError };
    if (!repo.commits) return { empty: null };
    const commit =
      repo.commits.find((c) => c.hash === repo.hash) ?? repo.commits[0];
    return commit ? { commit } : { empty: "No commits yet" };
  }
  if (repo.error) return { empty: repo.error };
  if (!repo.status) return { empty: null };
  const files = changedFiles(repo.status);
  const file = files.find((f) => f.name === repo.file) ?? files[0];
  return file ? { files, file } : { empty: "No local changes" };
}

export default function Side({
  repos,
  repo,
  visible,
  open,
  beside,
  update,
  write,
  client,
  memory,
}) {
  const { tab, status, error, file, commits, hash, historyError } = repo;
  const picked = useMemo(
    () => selection(repo),
    [tab, status, error, file, commits, hash, historyError],
  );
  const tabs = { changes: "Changes", history: "History" };
  return (
    <aside className="side">
      {repos.length > 1 && (
        <RepoList
          repos={repos}
          current={repo.id}
          visible={visible}
          open={open}
          beside={beside}
        />
      )}
      <div className="tabs" role="tablist" aria-label={repo.name}>
        {Object.entries(tabs).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => update(repo.id, { tab: key })}
          >
            {label}
          </button>
        ))}
      </div>
      {picked.file ? (
        <Changes
          repo={repo}
          files={picked.files}
          selected={picked.file}
          update={update}
          write={write}
          client={client}
          memory={memory}
        />
      ) : picked.commit ? (
        <History
          repo={repo}
          selected={picked.commit}
          update={update}
          memory={memory}
        />
      ) : (
        <div className="empty">
          {repo.failure && <p role="alert">{repo.failure}</p>}
          {picked.empty ?? <span className="late">Loading…</span>}
        </div>
      )}
    </aside>
  );
}
