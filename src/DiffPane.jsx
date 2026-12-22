import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import Rows from "./Rows";
import { Dnd } from "./dnd";
import { selection } from "./Side";
import { Benchmark } from "./desktop/benchmark";
import { ADD, DEL, FILE, HUNK, NOTE, diffRows } from "./desktop/diff";

const styles = {
  [ADD]: " add",
  [DEL]: " del",
  [HUNK]: " hunk",
  [FILE]: " filename",
  [NOTE]: " note",
};

function useDiff(client, repo, file, commit) {
  const { cache } = client;
  // A partly staged file has two diffs, which the viewer merges into one.
  const wanted = commit
    ? [{ key: `${repo.id}:${commit.hash}`, staged: false }]
    : [false, true]
        .filter((staged) => (staged ? file.staged : file.unstaged))
        .map((staged) => ({
          key: `${repo.id}:${JSON.stringify([file.name, staged])}`,
          staged,
        }));
  const names = wanted.map((w) => w.key).join("\n");
  function cached() {
    const found = wanted.map(({ key, staged }) => ({
      raw: cache.get(key),
      staged,
    }));
    return found.every((s) => s.raw !== undefined) ? found : null;
  }
  const [sources, setSources] = useState(cached);
  const [error, setError] = useState(null);
  // A commit never changes, so one read is enough.
  const generation = commit ? 0 : repo.seen;
  useEffect(() => {
    let active = true;
    if (wanted.every(({ key }) => cache.isCurrent(key, generation))) {
      setSources(cached());
      setError(null);
      return;
    }
    Promise.all(
      wanted.map(async ({ key, staged }) => {
        const raw = await client.preview(
          repo.id,
          commit ? undefined : file.name,
          commit?.hash,
          staged,
        );
        return { key, raw, staged };
      }),
    ).then(
      (loaded) => {
        if (!active) return;
        for (const { key, raw } of loaded) cache.put(key, raw, generation);
        setSources(loaded);
        setError(null);
      },
      (e) => {
        if (!active) return;
        setSources(null);
        setError(String(e));
      },
    );
    return () => {
      active = false;
    };
  }, [names, generation]);
  const rows = useMemo(
    () => sources && diffRows(sources, !!commit),
    [sources, !!commit],
  );
  return { rows, error };
}

function Diff({ client, repo, file, commit, head, update, write, memory }) {
  const { rows, error } = useDiff(client, repo, file, commit);
  const name = commit ? commit.title : file.name;
  const cut = commit ? 0 : name.lastIndexOf("/") + 1;
  const locked = repo.busy || repo.syncing === "pull" || repo.rev !== repo.seen;
  const partial = !commit && file.code === "M";
  return (
    <>
      {head(
        <>
          <span className="path" title={name}>
            <i>{name.slice(0, cut)}</i>
            <span>{name.slice(cut)}</span>
          </span>
          {rows?.adds > 0 && <span className="plus">+{rows.adds}</span>}
          {rows?.dels > 0 && <span className="minus">−{rows.dels}</span>}
        </>,
      )}
      {import.meta.env.VITE_RELAY_BENCH === "1" && !commit && (
        <Benchmark
          file={file.name}
          lines={rows}
          update={(changes) => update(repo.id, changes)}
        />
      )}
      {rows?.length ? (
        <Rows
          items={rows}
          className="code"
          height={20}
          memory={memory}
          place={repo.id + ":" + (commit?.hash ?? file.name)}
          tabIndex={0}
          role="region"
          aria-label={"Diff of " + name}
        >
          {(row, i) => (
            <div
              key={i}
              className={
                "line" +
                (styles[row.kind] ?? "") +
                (row.staged ? " staged" : "")
              }
            >
              {row.kind < HUNK && (
                <>
                  <i>{row.kind !== ADD && row.old}</i>
                  <i>{row.kind !== DEL && row.now}</i>
                </>
              )}
              <span>{row.text}</span>
              {row.kind === HUNK && partial && (
                <button
                  aria-disabled={locked || undefined}
                  onClick={() => {
                    if (locked) return;
                    const expected = rows.hunkAt(i);
                    write(
                      repo.id,
                      () =>
                        client.applyHunk(
                          repo.id,
                          file.name,
                          row.staged,
                          expected,
                        ),
                      { file: file.name },
                    );
                  }}
                >
                  {row.staged ? "Unstage hunk" : "Stage hunk"}
                </button>
              )}
            </div>
          )}
        </Rows>
      ) : (
        <div className="empty">
          {error ??
            (rows ? (
              "No text changes to show"
            ) : (
              <span className="late">Loading…</span>
            ))}
        </div>
      )}
    </>
  );
}

export default function DiffPane({
  client,
  repo,
  split,
  active,
  focus,
  close,
  update,
  write,
  memory,
}) {
  const { tab, status, error, file, commits, hash, historyError } = repo;
  const picked = useMemo(
    () => selection(repo),
    [tab, status, error, file, commits, hash, historyError],
  );
  const head = (content) => (
    <Dnd
      drag={split ? { id: "pane:" + repo.id, data: { id: repo.id } } : undefined}
      drop={split ? undefined : { id: "head:" + repo.id, disabled: true }}
    >
      {({ ref, listeners }) => (
        <header className="head" ref={ref} {...listeners}>
          {split && <strong>{repo.name}</strong>}
          {content}
          {split && (
            <button
              className="icon"
              aria-label={"Close " + repo.name}
              title="Close pane"
              onClick={close}
            >
              <X />
            </button>
          )}
        </header>
      )}
    </Dnd>
  );
  const shared = { client, repo, head, update, write, memory };
  return (
    <section
      className={"pane" + (active ? " active" : "")}
      aria-label={repo.name}
      onPointerDown={focus}
      onFocus={focus}
    >
      {picked.file ? (
        <Diff key={repo.id + picked.file.name} file={picked.file} {...shared} />
      ) : picked.commit ? (
        <Diff
          key={repo.id + picked.commit.hash}
          commit={picked.commit}
          {...shared}
        />
      ) : (
        <>
          {head(<span className="path" />)}
          <div className="empty">
            {picked.empty === "No local changes"
              ? repo.name + " has nothing to commit"
              : (picked.empty ?? <span className="late">Loading…</span>)}
          </div>
        </>
      )}
    </section>
  );
}
