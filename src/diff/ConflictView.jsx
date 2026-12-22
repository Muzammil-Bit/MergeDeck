import { useEffect, useMemo, useState } from "react";
import { UnfoldVertical } from "lucide-react";
import { isLocked, plural, problem } from "../repo";
import { useSettings } from "../settings";
import { languageOf, pieces as split, tokenize } from "./highlight";

// Lines around a conflict that stay visible, and the most lines one side shows.
const AROUND = 3;
const MOST = 400;

const linesOf = (text) => text.replace(/\r?\n$/, "").split(/\r?\n/);

function Lines({ lines, rules }) {
  let state = "";
  const shown = lines.slice(0, MOST);
  return (
    <>
      {shown.map((text, i) => {
        const { tokens, state: next } = tokenize(text, rules, state);
        state = next;
        return (
          <div key={i} className="line">
            <span>
              {split(text, tokens, []).map(([part, style], k) =>
                style ? (
                  <span key={k} className={style}>
                    {part}
                  </span>
                ) : (
                  part
                ),
              )}
            </span>
          </div>
        );
      })}
      {lines.length > MOST && <p className="rest">and {plural(lines.length - MOST, "more line")}</p>}
    </>
  );
}

// What both sides agree on. Only the lines next to a conflict matter at first.
function Same({ text, first, last, rules }) {
  const [open, setOpen] = useState(false);
  const lines = useMemo(() => linesOf(text), [text]);
  const head = first ? 0 : AROUND;
  const tail = last ? 0 : AROUND;
  const hidden = lines.length - head - tail;
  if (open || hidden <= 1) return <Lines lines={lines} rules={rules} />;
  return (
    <>
      <Lines lines={lines.slice(0, head)} rules={rules} />
      <button className="fold" onClick={() => setOpen(true)}>
        <UnfoldVertical /> Show {plural(hidden, "line")} without conflicts
      </button>
      <Lines lines={tail ? lines.slice(-tail) : []} rules={rules} />
    </>
  );
}

function Clash({ piece, at, count, sides, choice, choose, rules, locked }) {
  const options = { ours: "Use " + sides[0], theirs: "Use " + sides[1], both: "Use both" };
  const side = (key, name) => {
    const text = piece[key];
    const out = choice && choice !== key && choice !== "both";
    return (
      <div className={"clash-side " + key + (out ? " out" : "")}>
        <small>{name}</small>
        <div className="clash-lines">
          {text ? <Lines lines={linesOf(text)} rules={rules} /> : <p className="rest">Nothing here on this side</p>}
        </div>
      </div>
    );
  };
  return (
    <section className={"clash" + (choice ? " decided" : "")} aria-label={`Conflict ${at + 1} of ${count}`}>
      <header>
        <strong>
          Conflict {at + 1} of {count}
        </strong>
        <div className="modes" role="group" aria-label="What to keep">
          {Object.entries(options).map(([key, label]) => (
            <button key={key} aria-pressed={choice === key} disabled={locked} onClick={() => choose(choice === key ? null : key)}>
              {label}
            </button>
          ))}
        </div>
      </header>
      {side("ours", sides[0])}
      {side("theirs", sides[1])}
    </section>
  );
}

// Decides every conflict of a file on its own. Nothing is written before all of them are decided.
// Files without readable markers, such as pictures or deleted files, use the `fallback`.
export default function ConflictView({ client, repo, file, sides, act, memory, fallback }) {
  const [found, setFound] = useState(null);
  const place = `${repo.id}:choices:${file.name}`;
  const [choices, setChoices] = useState(() => memory.get(place) ?? { tag: null, list: [] });
  const { colours, tabSize } = useSettings();
  const rules = useMemo(() => (colours ? languageOf(file.name) : null), [file.name, colours]);
  useEffect(() => {
    let active = true;
    client.git("conflict", { id: repo.id, file: file.name }).then(
      // Most refreshes find the same file. Keep it then, so nothing is drawn again.
      (next) => active && setFound((now) => (now?.tag === next.tag ? now : next)),
      (e) => active && setFound({ error: problem(e).text }),
    );
    return () => {
      active = false;
    };
  }, [repo.id, file.name, repo.seen]);
  if (!found)
    return (
      <div className="empty">
        <span className="late">Loading…</span>
      </div>
    );
  const count = found.pieces?.filter((p) => p.text === undefined).length;
  if (!count) return fallback;

  const list = choices.tag === found.tag ? choices.list : [];
  const decided = Array.from({ length: count }, (_, i) => list[i]).filter(Boolean).length;
  const store = (list) => {
    const next = { tag: found.tag, list };
    memory.set(place, next);
    setChoices(next);
  };
  const every = (key) => store(Array(count).fill(key));
  const locked = isLocked(repo);
  let at = -1;
  return (
    <>
      <div className="conflict">
        <p>
          <strong>Both sides changed this file.</strong>{" "}
          {decided === count ? "Everything is decided." : `${decided} of ${plural(count, "conflict")} decided.`}
        </p>
        <div className="buttons">
          <button
            className="primary"
            disabled={locked || decided < count}
            onClick={async () => {
              if (await act.resolveWith(repo, file.name, found.tag, list)) memory.delete(place);
            }}
          >
            <span>Resolve file</span>
          </button>
          {count > 1 && (
            <>
              <button className="plain" disabled={locked} onClick={() => every("ours")}>
                Use {sides[0]} for all
              </button>
              <button className="plain" disabled={locked} onClick={() => every("theirs")}>
                Use {sides[1]} for all
              </button>
            </>
          )}
          <button className="plain" disabled={locked} onClick={() => act.openEditor(repo, file.name)}>
            Open in editor
          </button>
        </div>
      </div>
      <div className="code clashes" style={{ "--tab": tabSize }} role="region" aria-label={"Conflicts in " + file.name} tabIndex={0}>
        {found.pieces.map((piece, i) => {
          if (piece.text !== undefined)
            return <Same key={i} text={piece.text} first={i === 0} last={i === found.pieces.length - 1} rules={rules} />;
          const mine = ++at;
          return (
            <Clash
              key={i}
              {...{ piece, count, sides, rules, locked }}
              at={mine}
              choice={list[mine]}
              choose={(key) => store(Array.from({ length: count }, (_, k) => (k === mine ? key : (list[k] ?? null))))}
            />
          );
        })}
      </div>
    </>
  );
}
