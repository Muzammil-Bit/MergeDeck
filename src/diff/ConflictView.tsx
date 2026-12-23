import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Check, Ellipsis, UnfoldVertical } from "lucide-react";
import { isLocked, plural, problem } from "../data/repo";
import { useEditorName, useSettings } from "../data/settings";
import type { Change, Decision, Piece, Pieces } from "../data/api";
import type { Act, Client, Memory, OpenMenu, Repo } from "../types";
import { type Rules, languageOf, pieces as split, tokenize } from "./highlight";

type Sides = [ours: string, theirs: string];
/** What was decided so far. The tag says for which version of the file. */
interface Choices {
  tag: string | null;
  list: (Decision | null)[];
}

// Lines around a conflict that stay visible, and the most lines one side shows.
const AROUND = 3;
const MOST = 400;

const linesOf = (text: string) => text.replace(/\r?\n$/, "").split(/\r?\n/);

function Lines({ lines, rules }: { lines: string[]; rules: Rules | null }) {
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
function Same({ text, first, last, rules }: { text: string; first: boolean; last: boolean; rules: Rules | null }) {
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

function Clash({
  piece,
  at,
  count,
  sides,
  choice,
  choose,
  rules,
  locked,
}: {
  piece: Extract<Piece, { ours: string }>;
  at: number;
  count: number;
  sides: Sides;
  choice: Decision | null | undefined;
  choose: (choice: Decision | null) => void;
  rules: Rules | null;
  locked: boolean;
}) {
  const side = (key: "ours" | "theirs", name: string) => {
    const text = piece[key];
    const kept = choice === key || choice === "both";
    const pick = () => !locked && choose(choice === key ? null : key);
    return (
      <div
        className={"clash-side" + (kept ? " kept" : choice ? " out" : "")}
        role="button"
        tabIndex={0}
        aria-pressed={kept}
        aria-disabled={locked || undefined}
        aria-label={"Keep " + name}
        // Selecting text to copy it is not a choice.
        onClick={() => getSelection()?.isCollapsed !== false && pick()}
        onKeyDown={(e) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          pick();
        }}
      >
        <small>
          <span>{name}</span>
          {kept && (
            <em>
              <Check /> Kept
            </em>
          )}
        </small>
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
        {!choice && <small>Click the side to keep</small>}
        <button aria-pressed={choice === "both"} disabled={locked} onClick={() => choose(choice === "both" ? null : "both")}>
          Keep both
        </button>
      </header>
      {side("ours", sides[0])}
      {side("theirs", sides[1])}
    </section>
  );
}

// Decides every conflict of a file on its own. Nothing is written before all of them are decided.
// Files without readable markers, such as pictures or deleted files, use the `fallback`.
export default function ConflictView({
  client,
  repo,
  file,
  sides,
  act,
  memory,
  fallback,
  openMenu,
}: {
  client: Client;
  repo: Repo;
  file: Change;
  sides: Sides;
  act: Act;
  memory: Memory;
  fallback: ReactNode;
  openMenu: OpenMenu;
}) {
  const [found, setFound] = useState<(Partial<Pieces> & { error?: string }) | null>(null);
  const place = `${repo.id}:choices:${file.name}`;
  const [choices, setChoices] = useState(() => (memory.get(place) as Choices | undefined) ?? { tag: null, list: [] });
  const { colours, tabSize } = useSettings();
  const editor = useEditorName();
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
  const { tag, pieces } = found;
  const count = pieces?.filter((p) => p.text === undefined).length;
  if (!count || !pieces || tag === undefined) return fallback;

  const list = choices.tag === tag ? choices.list : [];
  const decided = Array.from({ length: count }, (_, i) => list[i]).filter(Boolean).length;
  const store = (list: Choices["list"]) => {
    const next: Choices = { tag, list };
    memory.set(place, next);
    setChoices(next);
  };
  const every = (key: Decision) => store(Array(count).fill(key));
  const locked = isLocked(repo);
  let at = -1;
  return (
    <>
      <div className="code clashes" style={{ "--tab": tabSize }} role="region" aria-label={"Conflicts in " + file.name} tabIndex={0}>
        {pieces.map((piece, i) => {
          if (piece.text !== undefined)
            return <Same key={i} text={piece.text} first={i === 0} last={i === pieces.length - 1} rules={rules} />;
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
      <footer className="resolve">
        <span role="status">{decided === count ? "Everything is decided" : `${decided} of ${plural(count, "conflict")} decided`}</span>
        {count > 1 && (
          <button
            className="icon"
            aria-label="Keep one side for all"
            title="Keep one side for all"
            disabled={locked}
            onClick={(e) =>
              openMenu(e, [
                { text: `Keep ${sides[0]} for all`, run: () => every("ours") },
                { text: `Keep ${sides[1]} for all`, run: () => every("theirs") },
              ])
            }
          >
            <Ellipsis />
          </button>
        )}
        <button className="plain" disabled={locked} onClick={() => act.openEditor(repo, file.name)}>
          Open in {editor}
        </button>
        <button
          className="primary"
          disabled={locked || decided < count}
          onClick={async () => {
            if (await act.resolveWith(repo, file.name, tag, list as Decision[])) memory.delete(place);
          }}
        >
          <span>Resolve file</span>
        </button>
      </footer>
    </>
  );
}
