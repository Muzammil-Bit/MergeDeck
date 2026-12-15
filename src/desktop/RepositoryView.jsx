import { useMemo, useEffect, useRef, useState } from "react";
import { Check, FileText, GitCommitHorizontal } from "lucide-react";
import { Benchmark } from "./benchmark";
import { diffRows } from "./diff";
import { cache } from "./cache";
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

function Preview({
  id,
  file,
  hash,
  staged,
  revision,
  update,
  applyHunk,
  disabled,
}) {
  const key = id + ":" + JSON.stringify([file, hash, staged]);
  const [raw, setRaw] = useState(() => cache.get(key));
  const [error, setError] = useState(null);
  const lines = useMemo(() => (raw ? diffRows(raw) : null), [raw]);
  useEffect(() => {
    let active = true;
    if (cache.isCurrent(key, revision)) return;
    client.preview(id, file, hash, staged).then(
      (raw) => {
        if (!active) return;
        cache.put(key, raw, revision);
        setRaw(raw);
        setError(null);
      },
      (e) => {
        if (!active) return;
        cache.delete(key);
        setRaw(undefined);
        setError(String(e));
      },
    );
    return () => {
      active = false;
    };
  }, [id, file, hash, staged, revision]);
  return (
    <div className="diff">
      {import.meta.env.VITE_RELAY_BENCH === "1" && (
        <Benchmark file={file} lines={lines} update={update} />
      )}
      <div className="filebar">
        {file && <span>{staged ? "Staged" : "Unstaged"}</span>}
        <strong>{file ?? hash.slice(0, 12)}</strong>
      </div>
      {lines ? (
        <Rows items={lines} className="code native-code" height={21}>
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
                {applyHunk && line.startsWith("@@ ") && (
                  <button
                    className="hunk-action"
                    type="button"
                    disabled={disabled}
                    onClick={() => applyHunk(lines.hunkAt(i))}
                  >
                    {staged ? "Unstage hunk" : "Stage hunk"}
                  </button>
                )}
                {line}
              </div>
            );
          }}
        </Rows>
      ) : (
        <div className="empty">
          {error ??
            (raw === "" ? "No net changes to display" : "Loading diff…")}
        </div>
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
  // A new pane, refresh or filesystem event starts a fresh cache generation.
  const revision = useMemo(() => Symbol(), [id, manual, version]);
  useEffect(() => {
    const refresh = () => {
      cache.invalidate(id);
      bump((n) => n + 1);
    };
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
      cache.invalidate(id);
      bump((n) => n + 1);
    }
  }
  const changes = mode === "Changes";
  const key = id + ":status";
  const [snapshot, setSnapshot] = useState(() => cache.get(key));
  const [verified, setVerified] = useState(null);
  const [log, setLog] = useState(null);
  useEffect(() => {
    let active = true;
    client.status(id).then(
      (value) => {
        if (!active) return;
        cache.put(key, value);
        setSnapshot(value);
        setVerified(revision);
        update({ branch: value.branch, changeCount: value.count });
      },
      (error) => {
        if (!active) return;
        cache.delete(key);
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
  const selected = useMemo(() => {
    if (!items?.length) return null;
    return (
      items.find((item) =>
        changes
          ? item.name === repo.file && item.staged === repo.staged
          : item.hash === repo.hash,
      ) ??
      items.find((item) => changes && item.name === repo.file) ??
      items[0]
    );
  }, [items, changes, repo.file, repo.staged, repo.hash]);
  const staged = useMemo(
    () =>
      changes && items
        ? items.filter((item) => item.staged).map((item) => item.name)
        : [],
    [changes, items],
  );
  const conflict = useMemo(
    () => items?.some((item) => item.status === "Conflict"),
    [items],
  );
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
  const ready =
    verified === revision &&
    staged.length > 0 &&
    !!repo.draft?.trim() &&
    !repo.pending &&
    !conflict;
  return (
    <>
      <Rows key={mode} items={items} className="list" height={25}>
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
                disabled={
                  verified !== revision ||
                  repo.pending ||
                  item.status === "Conflict"
                }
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
        update={update}
        staged={selected.staged}
        disabled={verified !== revision || repo.pending}
        applyHunk={
          changes && selected.status === "M"
            ? (expected) =>
                write(
                  () =>
                    client.applyHunk(
                      id,
                      selected.name,
                      selected.staged,
                      expected,
                    ),
                  { file: selected.name, staged: selected.staged },
                )
            : null
        }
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
