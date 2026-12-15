import { useState } from "react";
import GitActions from "./desktop/GitActions";
import RepositoryView from "./desktop/RepositoryView";
import {
  ChevronDown,
  Columns2,
  Rows2,
  PanelsTopLeft,
  Maximize2,
  Minimize2,
  GitCommitHorizontal,
  FileCode2,
  FileText,
  RefreshCw,
  CheckCheck,
  FilePlus2,
} from "lucide-react";
import { patch } from "./data";
function Diff({ name, raw, added }) {
  const lines = raw.split("\n");
  let a = added ? 1 : 12,
    b = a;
  return (
    <div className="diff">
      <div className="filebar">
        <FileCode2 />
        <strong>{name}</strong>
        <span className="grow" />
        <b className="green">
          +{lines.filter((l) => l.startsWith("+")).length}
        </b>
        <b className="red">−{lines.filter((l) => l.startsWith("-")).length}</b>
      </div>
      <div className="code" key={name + raw}>
        <div className="hunk">
          @@ -{added ? 0 : a},{lines.filter((l) => l[0] !== "+").length} +{b},
          {lines.filter((l) => l[0] !== "-").length} @@
        </div>
        {lines.map((l, i) => (
          <div
            className={
              "line " + (l[0] === "+" ? "add" : l[0] === "-" ? "del" : "")
            }
            key={i}
          >
            <i>{l[0] !== "+" && a++}</i>
            <i>{l[0] !== "-" && b++}</i>
            <em>{l[0]}</em>
            <code>
              {l
                .slice(1)
                .split(/(\b\w+\b|"[^"]*")/g)
                .map((w, j) => (
                  <span
                    key={j}
                    className={
                      /^(class|extends|final|const|return|this|super|required|public|private|async|await|new|var|int|bool|string|true|export|void|function)$/.test(
                        w,
                      )
                        ? "kw"
                        : /^[A-Z]/.test(w)
                          ? "type"
                          : /^(\d|")/.test(w)
                            ? "lit"
                            : ""
                    }
                  >
                    {w}
                  </span>
                ))}
            </code>
          </div>
        ))}
      </div>
    </div>
  );
}
export function Pane({
  components: { Tool, RepoAvatar, Branch, ViewSwitch, Include, Commit },
  r,
  update,
  focus,
  active,
  zoom,
  position,
  setPosition,
  autoRight,
  zoomed,
  canZoom,
  notify,
}) {
  const [revision, refresh] = useState(0);
  const { mode, files, history, draft } = r,
    changes = mode === "Changes",
    count = files.filter((f) => f.checked).length;
  const item = changes ? files[r.file] : history[r.selected];
  function toggle(i) {
    update({
      files: files.map((f, j) => ({
        ...f,
        checked:
          i === -1 ? count !== files.length : i === j ? !f.checked : f.checked,
      })),
    });
  }
  function commit() {
    if (!count || !draft.trim()) return;
    const entries = files
      .filter((f) => f.checked)
      .map((f) => ({ ...f, diff: patch(f.name) }));
    update({
      history: [
        { title: draft, time: "Just now", ...entries[0], entries },
        ...history,
      ],
      file: 0,
      selected: 0,
      part: 0,
      draft: "",
      files: files.filter((f) => !f.checked),
    });
    notify("Simulated commit in " + r.name);
  }
  const right = position === "right" || (position === "auto" && autoRight);
  const PositionIcon =
    position === "auto" ? PanelsTopLeft : right ? Columns2 : Rows2;
  const show = item?.entries?.[r.part || 0] || item;
  return (
    <section
      data-diff={right ? "right" : "below"}
      className={active ? "current" : ""}
      onPointerDown={focus}
      onFocus={focus}
      style={{ "--tone": r.color }}
    >
      <div className="repohead">
        <RepoAvatar r={r} />
        <h2>{r.name}</h2>
        {r.path ? (
          <GitActions
            key={r.id}
            repo={r}
            update={update}
            notify={notify}
            refresh={() => refresh((n) => n + 1)}
          />
        ) : (
          <Branch r={r} update={update} />
        )}
        {!r.path && <span className="grow" />}
        <Tool
          label={r.path ? "Refresh repository" : "Fetch origin"}
          icon={RefreshCw}
          onClick={() =>
            r.path
              ? refresh((n) => n + 1)
              : notify(r.name + " · Up to date (demo)")
          }
        />
        <label className="switcher" title="Diff position">
          <PositionIcon />
          <ChevronDown />
          <select
            aria-label={"Diff position for " + r.name}
            value={position}
            onChange={(e) => setPosition(e.target.value)}
          >
            <option value="auto">Automatic</option>
            <option value="right">Side by side</option>
            <option value="below">Below files</option>
          </select>
        </label>
        {canZoom && (
          <Tool
            icon={zoomed ? Minimize2 : Maximize2}
            label={zoomed ? "Restore split" : "Focus repository"}
            onClick={zoom}
          />
        )}
      </div>
      <div className="views">
        <ViewSwitch
          label={r.name + " view"}
          value={mode}
          onChange={(mode) => update({ mode })}
        />
        <span className="grow" />
        {!r.path && changes && files.length > 0 && (
          <button
            className="all"
            onClick={() => toggle(-1)}
            aria-label="Toggle all files"
            title="Toggle all files"
          >
            <CheckCheck />
          </button>
        )}
      </div>
      {r.path ? (
        <RepositoryView
          key={r.id}
          repo={r}
          revision={revision}
          notify={notify}
          update={update}
        />
      ) : changes && !files.length ? (
        <div className="empty">
          <CheckCheck />
          No local changes
          <button onClick={() => update({ mode: "History" })}>
            View history
          </button>
        </div>
      ) : (
        <>
          <div className="list">
            {(changes ? files : history).map((f, i) => (
              <div key={i} className={"file " + (f === item ? "chosen" : "")}>
                {changes && (
                  <Include
                    color={r.color}
                    label={"Include " + f.name}
                    checked={f.checked}
                    onChange={() => toggle(i)}
                  />
                )}
                <button
                  onClick={() =>
                    update(changes ? { file: i } : { selected: i, part: 0 })
                  }
                >
                  {changes ? (
                    f.added ? (
                      <FilePlus2 />
                    ) : (
                      <FileText />
                    )
                  ) : (
                    <GitCommitHorizontal />
                  )}
                  <span>{changes ? f.name : f.title}</span>
                  {changes ? (
                    <b className={f.added ? "green" : "amber"}>
                      {f.added ? "A" : "M"}
                    </b>
                  ) : (
                    <small>{f.time}</small>
                  )}
                </button>
              </div>
            ))}
          </div>
          {item.entries?.length > 1 && (
            <select
              aria-label="Committed file"
              value={r.part || 0}
              onChange={(e) => update({ part: +e.target.value })}
            >
              {item.entries.map((f, i) => (
                <option key={i} value={i}>
                  {f.name}
                </option>
              ))}
            </select>
          )}
          <Diff
            name={show.name}
            added={show.added}
            raw={changes ? patch(show.name) : show.diff}
          />
          {changes && (
            <div className="commit">
              <Commit r={r} count={count} commit={commit} update={update} />
            </div>
          )}
        </>
      )}
    </section>
  );
}
