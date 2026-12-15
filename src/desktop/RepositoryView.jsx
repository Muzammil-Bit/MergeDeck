import { useEffect, useRef, useState } from "react";
import { Check, FileText, GitCommitHorizontal } from "lucide-react";
import { client } from "./client";

// Keep only the visible rows plus a small scroll buffer in the DOM.
function Rows({ items, height, className, children }) {
  const ref = useRef(null);
  const [top, setTop] = useState(0);
  const [size, setSize] = useState(600);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize(entry.contentRect.height),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const start = Math.max(0, Math.floor(top / height) - 8);
  const end = Math.ceil((top + size) / height) + 8;
  return (
    <div
      className={className}
      ref={ref}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: items.length * height }}>
        <div style={{ transform: `translateY(${start * height}px)` }}>
          {items.slice(start, end).map((item, i) => children(item, start + i))}
        </div>
      </div>
    </div>
  );
}

function Preview({ id, file, hash, staged, revision }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    client.preview(id, file, hash, staged).then(
      (raw) => {
        if (!active) return;
        if (!raw) return setResult({ message: "No net changes to display" });
        const lines = raw.split("\n");
        if (lines.at(-1) === "") lines.pop();
        setResult({ lines });
      },
      (e) => active && setResult({ message: String(e) }),
    );
    return () => {
      active = false;
    };
  }, [id, file, hash, staged, revision]);
  return (
    <div className="diff">
      <div className="filebar">
        {file && <span>{staged ? "Staged" : "Unstaged"}</span>}
        <strong>{file ?? hash.slice(0, 12)}</strong>
      </div>
      {result?.lines ? (
        <Rows items={result.lines} className="code native-code" height={21}>
          {(line, i) => {
            const style = /^(diff --git |@@|--- |\+\+\+ )/.test(line)
              ? "meta"
              : line[0] === "+"
                ? "add"
                : line[0] === "-"
                  ? "del"
                  : "";
            return (
              <div key={i} className={"line " + style}>
                {line}
              </div>
            );
          }}
        </Rows>
      ) : (
        <div className="empty">{result?.message ?? "Loading diff…"}</div>
      )}
    </div>
  );
}

export default function RepositoryView({
  repo,
  revision: manual,
  update,
  notify,
}) {
  const { id, mode } = repo;
  const [version, bump] = useState(0);
  const revision = manual + version;
  useEffect(() => {
    const refresh = () => bump((n) => n + 1);
    const stop = client.watch(id, refresh, () =>
      notify("Live refresh unavailable for " + repo.name),
    );
    window.addEventListener("focus", refresh);
    return () => {
      stop();
      window.removeEventListener("focus", refresh);
    };
  }, [id]);
  async function write(action, next) {
    if (repo.pending) return;
    update({ pending: true, failure: null });
    try {
      await action();
      update({ ...next, pending: false });
      if (next.draft === "") notify("Committed in " + repo.name);
    } catch (e) {
      update({ failure: String(e), pending: false });
    } finally {
      bump((n) => n + 1);
    }
  }
  const changes = mode === "Changes";
  const [snapshot, setSnapshot] = useState(null);
  const [log, setLog] = useState(null);
  useEffect(() => {
    let active = true;
    client.status(id).then(
      (value) => {
        if (!active) return;
        setSnapshot(value);
        update({ branch: value.branch, changeCount: value.count });
      },
      (error) => {
        if (!active) return;
        setSnapshot({ error: String(error) });
        update({ branch: "—", changeCount: null });
      },
    );
    return () => {
      active = false;
    };
  }, [id, revision]);
  useEffect(() => {
    if (changes || snapshot?.unborn) return;
    let active = true;
    client.history(id).then(
      (commits) => active && setLog({ commits }),
      (e) => active && setLog({ error: String(e) }),
    );
    return () => {
      active = false;
    };
  }, [changes, id, revision, snapshot?.unborn]);
  const error = changes
    ? snapshot?.error
    : snapshot?.unborn
      ? null
      : log?.error;
  const items = changes
    ? snapshot?.files
    : snapshot?.unborn
      ? []
      : log?.commits;
  if (error || !items?.length)
    return (
      <div className="empty">
        {error ??
          (!items
            ? "Loading…"
            : changes
              ? "No local changes"
              : "No commits yet")}
      </div>
    );
  const selected =
    items.find((item) =>
      changes
        ? item.name === repo.file && item.staged === repo.staged
        : item.hash === repo.hash,
    ) ??
    items.find((item) => changes && item.name === repo.file) ??
    items[0];
  const staged = changes
    ? items.filter((item) => item.staged).map((item) => item.name)
    : [];
  const ready =
    staged.length > 0 &&
    !!repo.draft?.trim() &&
    !repo.pending &&
    !items.some((item) => item.status === "Conflict");
  return (
    <>
      <Rows key={mode} items={items} className="list" height={27}>
        {(item) => (
          <div
            key={item.hash ?? String(item.staged) + item.name}
            className={"file " + (selected === item ? "chosen" : "")}
          >
            {changes && (
              <button
                type="button"
                className={item.staged ? "tick yes" : "tick"}
                aria-label={(item.staged ? "Unstage " : "Stage ") + item.name}
                disabled={repo.pending || item.status === "Conflict"}
                onClick={() =>
                  write(() => client.stage(id, item.name, !item.staged), {
                    file: item.name,
                    staged: !item.staged,
                  })
                }
              >
                {item.staged && <Check />}
              </button>
            )}
            <button
              title={item.name ?? item.title}
              onClick={() =>
                update(
                  changes
                    ? { file: item.name, staged: item.staged }
                    : { hash: item.hash },
                )
              }
            >
              {changes ? <FileText /> : <GitCommitHorizontal />}
              <span>{item.name ?? item.title}</span>
              {changes ? (
                <b className={item.status === "D" ? "red" : "amber"}>
                  {item.status}
                </b>
              ) : (
                <small>{item.time}</small>
              )}
            </button>
          </div>
        )}
      </Rows>
      <Preview
        key={JSON.stringify([
          mode,
          selected.name,
          selected.hash,
          selected.staged,
        ])}
        id={id}
        file={selected.name}
        hash={selected.hash}
        revision={revision}
        staged={selected.staged}
      />
      {changes && (
        <form
          className="commit"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready)
              write(() => client.commit(id, repo.draft, staged), {
                draft: "",
                hash: null,
              });
          }}
        >
          {repo.failure && <div role="alert">{repo.failure}</div>}
          <input
            aria-label={repo.name + " summary"}
            placeholder="Commit summary"
            disabled={repo.pending}
            value={repo.draft ?? ""}
            onChange={(e) => update({ draft: e.target.value })}
          />
          <button type="submit" disabled={!ready} data-ready={ready}>
            <GitCommitHorizontal /> Commit {staged.length} staged{" "}
            {staged.length === 1 ? "file" : "files"}
          </button>
        </form>
      )}
    </>
  );
}
