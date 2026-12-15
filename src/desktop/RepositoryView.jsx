import { useEffect, useRef, useState } from "react";
import { FileText, GitCommitHorizontal } from "lucide-react";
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

function Preview({ id, file, hash }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    let active = true;
    client.preview(id, file, hash).then(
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
  }, [id, file, hash]);
  return (
    <div className="diff">
      <div className="filebar">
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

export default function RepositoryView({ repo, revision, update }) {
  const { id, mode } = repo;
  const changes = mode === "Changes";
  const [snapshot, setSnapshot] = useState(null);
  const [log, setLog] = useState(null);
  useEffect(() => {
    let active = true;
    client.status(id).then(
      (value) => {
        if (!active) return;
        setSnapshot(value);
        update({ branch: value.branch, changeCount: value.files.length });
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
    if (changes) return;
    let active = true;
    client.history(id).then(
      (commits) => active && setLog({ commits }),
      (e) => active && setLog({ error: String(e) }),
    );
    return () => {
      active = false;
    };
  }, [changes, id, revision]);
  const error = changes ? snapshot?.error : log?.error;
  const items = changes ? snapshot?.files : log?.commits;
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
      changes ? item.name === repo.file : item.hash === repo.hash,
    ) ?? items[0];
  return (
    <>
      <Rows key={mode + revision} items={items} className="list" height={27}>
        {(item) => (
          <div
            key={item.name ?? item.hash}
            className={"file " + (selected === item ? "chosen" : "")}
          >
            <button
              title={item.name ?? item.title}
              onClick={() =>
                update(changes ? { file: item.name } : { hash: item.hash })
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
        key={JSON.stringify([mode, revision, selected.name, selected.hash])}
        id={id}
        file={selected.name}
        hash={selected.hash}
      />
    </>
  );
}
