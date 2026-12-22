import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, SlidersHorizontal, UnfoldVertical, X } from "lucide-react";
import Empty from "../Empty";
import Rows from "../Rows";
import ImageDiff, { isPicture } from "./ImageDiff";
import { problem, short } from "../repo";
import { rowHeight, setSettings, useSettings } from "../settings";
import { languageOf, pieces, tokenize } from "./highlight";
import {
  ADD,
  DEL,
  NOTE,
  arrange,
  changedPart,
  facts,
  linesOf,
  marksOf,
  parse,
  rangesOf,
  search,
  textOf,
} from "./model";

const styles = { [ADD]: " add", [DEL]: " del", [NOTE]: " note" };
const STEP = 20;

// Reads a patch, keeps the last one visible while a newer one loads, and remembers both.
export function usePatch({ client, source, generation, view }) {
  const { cache } = client;
  const key = source.key + "|" + (view.quiet ? "q" : "") + (view.full ? "f" : "") + (view.large ? "l" : "");
  const [state, setState] = useState(() => ({ key, patch: cache.get(key) }));
  useEffect(() => {
    let active = true;
    const known = cache.get(key);
    if (known && cache.isCurrent(key, generation)) {
      setState({ key, patch: known, read: generation });
      return;
    }
    source.load(view).then(
      (patch) => {
        // Most refreshes find the same patch. Keep the parsed one then.
        if (known && known.tag === patch.tag && known.raw === patch.raw)
          patch = String(known.staged) === String(patch.staged) ? known : { ...patch, parsed: known.parsed };
        patch.parsed ??= parse(patch.raw);
        cache.put(key, patch, generation, patch.raw.length);
        if (active) setState({ key, patch, read: generation });
      },
      (e) => active && setState({ key, error: problem(e), read: generation }),
    );
    return () => {
      active = false;
    };
  }, [key, generation]);
  return state;
}

// A hunk can start in the middle of a comment. Then the comment ends before another one begins.
function stateAbove(parsed, rules, row) {
  const { open, close } = rules.comment ?? {};
  if (!open) return "";
  for (let i = row; i < Math.min(row + 60, parsed.count) && parsed.kinds[i] <= DEL; i++) {
    const text = textOf(parsed, i);
    const end = text.indexOf(close);
    const start = text.indexOf(open);
    if (end >= 0 && (start < 0 || end < start)) return close;
    if (start >= 0) return "";
  }
  return "";
}

// Colours for a row. Comments can span lines, so rows remember how they ended.
function tokensOf(parsed, rules, row) {
  parsed.tokens ??= new Map();
  const memo = parsed.tokens;
  let found = memo.get(row);
  if (found) return found.tokens;
  if (memo.size > 4000) memo.clear();
  let from = row;
  while (from > 0 && row - from < 300 && parsed.kinds[from - 1] <= DEL && !memo.has(from - 1)) from--;
  let last = memo.get(from - 1);
  if (!last) {
    const state = stateAbove(parsed, rules, from);
    last = { old: state, now: state };
  }
  for (; from <= row; from++) {
    const removed = parsed.kinds[from] === DEL;
    const { tokens, state } = tokenize(textOf(parsed, from), rules, removed ? last.old : last.now);
    last = {
      tokens,
      old: parsed.kinds[from] === ADD ? last.old : state,
      now: removed ? last.now : state,
    };
    memo.set(from, last);
  }
  return last.tokens;
}

function Text({ parsed, rules, row, hits, current }) {
  const text = textOf(parsed, row);
  const kind = parsed.kinds[row];
  if (kind === NOTE) return <span>{text}</span>;
  const marks = [];
  const pair = parsed.pairs[row];
  if (pair >= 0) {
    const part = changedPart(text, textOf(parsed, pair));
    if (part && part[1] > part[0]) marks.push([...part, "changed"]);
  }
  for (const hit of hits ?? []) marks.push([hit.from, hit.to, hit === current ? "hit current" : "hit"]);
  return (
    <span>
      {pieces(text, rules ? tokensOf(parsed, rules, row) : [], marks).map(([part, style], i) =>
        style ? (
          <span key={i} className={style}>
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </span>
  );
}

function Search({ value, setValue, found, at, go, close }) {
  return (
    <div className="search">
      <input
        autoFocus
        aria-label="Find in this diff"
        placeholder="Find in this diff"
        value={value}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            go(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
        }}
      />
      <small>{value && (found.length ? `${at + 1} of ${found.length}` : "Not found")}</small>
      <button className="icon" aria-label="Previous match" disabled={!found.length} onClick={() => go(-1)}>
        <ChevronUp />
      </button>
      <button className="icon" aria-label="Next match" disabled={!found.length} onClick={() => go(1)}>
        <ChevronDown />
      </button>
      <button className="icon" aria-label="Close search" onClick={close}>
        <X />
      </button>
    </div>
  );
}

function Submodule({ raw, openInside }) {
  const find = (sign) =>
    new RegExp(`^\\${sign}Subproject commit ([\\da-f]+)(-dirty)?`, "m").exec(raw);
  const [before, after] = [find("-"), find("+")];
  return (
    <Empty
      art="nested"
      title="Submodule"
      actions={
        openInside && (
          <button className="plain" onClick={openInside}>
            Open submodule
          </button>
        )
      }
    >
      {!before
          ? `Added at commit ${short(after?.[1] ?? "")}`
          : !after
            ? `Removed. It was at commit ${short(before[1])}`
            : before[1] === after[1]
              ? "It points to the same commit, but has changes of its own."
              : `Moved from commit ${short(before[1])} to ${short(after[1])}`}
      {before && after && before[1] !== after[1] && after[2] && ", with uncommitted changes"}
    </Empty>
  );
}

const units = ["bytes", "KB", "MB", "GB"];
export function sizeOf(bytes) {
  let unit = 0;
  while (bytes >= 1024 && unit < 3) {
    bytes /= 1024;
    unit++;
  }
  return `${unit ? bytes.toFixed(1) : bytes} ${units[unit]}`;
}

// The options button of a diff. It lives in the pane's header.
export function DiffOptions({ openMenu, find, whole, setWhole }) {
  const { split, quiet, tabSize } = useSettings();
  return (
    <button
      className="icon"
      aria-label="Diff options"
      title="Diff options"
      onClick={(e) =>
        openMenu(e, [
          { text: "Side by side", checked: split, run: () => setSettings({ split: !split }) },
          { text: "Hide whitespace changes", checked: quiet, run: () => setSettings({ quiet: !quiet }) },
          { text: "Show the whole file", checked: whole, run: () => setWhole(!whole) },
          {
            text: "Tab size",
            items: [2, 4, 8].map((size) => ({
              text: `${size} spaces`,
              checked: tabSize === size,
              run: () => setSettings({ tabSize: size }),
            })),
          },
          null,
          { text: "Find in this diff…", run: find },
        ])
      }
    >
      <SlidersHorizontal />
    </button>
  );
}

export default function DiffView({
  client,
  id,
  name,
  source,
  generation = 0,
  // Present when lines can be staged.
  lines,
  pictures,
  actions,
  openMenu,
  openInside,
  launch,
  finding,
  setFinding,
  whole,
  memory,
  onRead,
}) {
  const settings = useSettings();
  const { quiet, split } = settings;
  const [large, setLarge] = useState(false);
  const [open, setOpen] = useState([]);
  const full = whole || open.length > 0;
  const view = { quiet, full, large };
  const { key, patch, error, read } = usePatch({ client, source, generation, view });
  // Switching to the whole file keeps the old rows until the new ones are there.
  const shown = useRef(null);
  if (patch) shown.current = { patch, full: key.split("|").pop().includes("f") };
  const ready = patch ? shown.current : error ? null : shown.current;
  const parsed = ready?.patch.parsed;
  useEffect(() => {
    onRead?.(parsed);
  }, [parsed]);
  const rows = useMemo(
    () =>
      parsed &&
      arrange(parsed, {
        full: ready.full,
        split,
        open: whole ? [[1, Infinity]] : open,
      }),
    [parsed, ready?.full, split, open, whole],
  );
  const about = useMemo(() => parsed && facts(parsed.head), [parsed]);
  const rules = useMemo(() => (settings.colours ? languageOf(name) : null), [name, settings.colours]);

  // Lines change their look at once. Only a patch that was read later replaces this guess,
  // because the one on screen still has the old look while the new one loads.
  const total = parsed ? parsed.adds + parsed.dels : 0;
  const staged = useMemo(
    () => marksOf(ready?.patch.staged ?? [], total),
    [ready?.patch, total],
  );
  const [guess, setGuess] = useState(null);
  const newest = useRef(generation);
  newest.current = generation;
  const show = (marks) => setGuess({ marks, since: newest.current });
  const holds = guess && !(read > guess.since) && guess.marks.length === staged.length;
  const marks = holds ? guess.marks : staged;
  const selectable = !!lines && !quiet && !!patch;
  async function stage(next) {
    if (lines.locked) return;
    show(next);
    if (!(await lines.stage(rangesOf(next), patch.tag, view))) setGuess(null);
  }
  const drag = useRef(null);
  function startDrag(e) {
    const line = e.target.closest("[data-line]");
    if (!line || !selectable || lines.locked || e.button) return;
    e.preventDefault();
    const at = Number(line.dataset.line);
    const base = marks;
    const on = !base[at];
    const paint = (to) => {
      const next = base.slice();
      next.fill(on ? 1 : 0, Math.min(at, to), Math.max(at, to) + 1);
      drag.current = next;
      show(next);
    };
    paint(at);
    const move = (e) => {
      const over = e.target.closest?.("[data-line]");
      if (over) paint(Number(over.dataset.line));
    };
    const stop = () => {
      document.removeEventListener("pointerover", move);
      stage(drag.current);
    };
    document.addEventListener("pointerover", move);
    document.addEventListener("pointerup", stop, { once: true });
  }
  function lineMenu(e) {
    if (!selectable) return;
    const at = Number(e.target.closest("[data-order]")?.dataset.order ?? -1);
    if (at < 0) return;
    const block = rows.folds.map((fold) => fold.hunk >= 0 && linesOf(parsed, rows, fold)).find((l) => l && l.includes(at)) ?? [at];
    const toggle = (list, on) => {
      const next = marks.slice();
      for (const i of list) next[i] = on ? 1 : 0;
      return next;
    };
    const only = (list) => rangesOf(toggle(list, true).map((_, i) => (list.includes(i) ? 1 : 0)));
    const whole = block.every((i) => marks[i]);
    openMenu(e, [
      { text: marks[at] ? "Unstage line" : "Stage line", off: lines.locked, run: () => stage(toggle([at], !marks[at])) },
      { text: whole ? "Unstage hunk" : "Stage hunk", off: lines.locked, run: () => stage(toggle(block, !whole)) },
      null,
      { text: "Discard line", off: lines.locked || !lines.discard, run: () => lines.discard("line", only([at]), patch.tag, view) },
      { text: "Discard hunk", off: lines.locked || !lines.discard, run: () => lines.discard("hunk", only(block), patch.tag, view) },
    ]);
  }

  // Search works on the rows that are on screen, so a hidden match is never counted.
  const box = useRef(null);
  const [hit, setHit] = useState(0);
  const text = finding ?? "";
  const { found, byRow, place } = useMemo(() => {
    const byRow = new Map();
    if (!text || !rows) return { found: [], byRow };
    const place = new Map();
    rows.right?.forEach((row, i) => row >= 0 && place.set(row, i));
    rows.left.forEach((row, i) => row >= 0 && place.set(row, i));
    const found = search(parsed, text).filter((h) => place.has(h.row));
    for (const h of found) byRow.set(h.row, [...(byRow.get(h.row) ?? []), h]);
    return { found, byRow, place };
  }, [text, rows]);
  useEffect(() => setHit(0), [text]);
  const current = found[Math.min(hit, found.length - 1)];
  const go = (step) => setHit((hit + step + found.length) % found.length);

  // Both halves of a side-by-side view scroll sideways together.
  const slide = (x) => box.current?.style.setProperty("--x", -x + "px");
  const bar = useRef(null);

  const searchBar = finding != null && (
    <Search
      value={text}
      setValue={setFinding}
      found={found}
      at={Math.min(hit, found.length - 1)}
      go={go}
      close={() => setFinding(null)}
    />
  );
  if (error && !ready) {
    const tooLarge = error.code === "large" && !large;
    return (
      <Empty
        art={tooLarge ? "large" : "lost"}
        title={tooLarge ? "This diff is very large" : "Can’t show this diff"}
        actions={
          tooLarge && (
            <button className="plain" onClick={() => setLarge(true)}>
              Load it anyway
            </button>
          )
        }
      >
        {tooLarge ? "It may take a moment to show." : error.text}
      </Empty>
    );
  }
  if (!ready)
    return (
      <div className="empty">
        <span className="late">Loading…</span>
      </div>
    );
  const { patch: data } = ready;
  if (pictures && isPicture(name))
    return <ImageDiff client={client} id={id} pictures={pictures} generation={generation} sizes={data.sizes} />;
  if (/^[+-]Subproject commit /m.test(data.raw.slice(0, 2000)))
    return <Submodule raw={data.raw} openInside={openInside} />;
  const lfs = /^[+ -]version https:\/\/git-lfs/m.test(data.raw.slice(0, 1000));
  const notes = [
    about.from && `Renamed from ${about.from}`,
    about.mode,
    lfs && "Stored with Git LFS. This is the pointer to the real file.",
    quiet && total > 0 && lines && "Whitespace changes are hidden, so single lines cannot be staged.",
  ].filter(Boolean);
  if (!parsed.count) {
    const [before, after] = data.sizes ?? [];
    const size =
      about.binary &&
      (before == null
        ? `It has ${sizeOf(after ?? 0)}.`
        : after == null
          ? `It had ${sizeOf(before)}.`
          : `It went from ${sizeOf(before)} to ${sizeOf(after)}.`);
    return (
      <Empty
        art={about.binary ? "binary" : quiet ? "spaces" : "blank"}
        title={
          about.binary
            ? "This is a binary file"
            : quiet
              ? "Only whitespace changed"
              : about.created
                ? "This file is empty"
                : "No text changes to show"
        }
        actions={
          about.binary &&
          launch && (
            <button className="plain" onClick={launch}>
              Open with its usual app
            </button>
          )
        }
      >
        {[...notes, size].filter(Boolean).map((note) => (
          <span key={note}>{note}</span>
        ))}
      </Empty>
    );
  }

  const gutter = (row, side) => {
    const kind = parsed.kinds[row];
    const line = (kind === ADD || kind === DEL) && selectable ? parsed.order[row] : undefined;
    return (
      <i key={side} data-line={line}>
        {side === "old" ? kind !== ADD && parsed.olds[row] : kind !== DEL && parsed.news[row]}
      </i>
    );
  };
  const looks = (row) => {
    const kind = parsed.kinds[row];
    const on = (kind === ADD || kind === DEL) && selectable && marks[parsed.order[row]];
    return (styles[kind] ?? "") + (on ? " staged" : "");
  };
  const orderOf = (row) =>
    parsed.kinds[row] === ADD || parsed.kinds[row] === DEL ? parsed.order[row] : undefined;
  const words = (row) => (
    <Text parsed={parsed} rules={rules} row={row} hits={byRow.get(row)} current={current} />
  );
  function foldRow(i, fold) {
    const hidden = fold.to - fold.from + 1;
    const show = (from, to) => setOpen((list) => [...list, [from, to]]);
    const buttons = [];
    if (hidden > 0 && hidden <= 2 * STEP)
      buttons.push([UnfoldVertical, `Show ${hidden} hidden lines`, () => show(fold.from, fold.to)]);
    else if (hidden > 0) {
      if (fold.from > 1) buttons.push([ChevronDown, "Show more lines below", () => show(fold.from, fold.from + STEP - 1)]);
      if (fold.to !== Infinity) buttons.push([ChevronUp, "Show more lines above", () => show(fold.to - STEP + 1, fold.to)]);
    }
    const block = selectable && fold.hunk >= 0 ? linesOf(parsed, rows, fold) : [];
    const on = block.length > 0 && block.every((k) => marks[k]);
    return (
      <div key={i} className={"line hunk" + (on ? " staged" : "")}>
        <i className="expand">
          {!data.raw.startsWith("diff --cc") &&
            buttons.map(([Icon, label, run]) => (
              <button key={label} aria-label={label} title={label} onClick={run}>
                <Icon />
              </button>
            ))}
        </i>
        <span>{fold.title || (hidden > 0 && hidden !== Infinity ? `${hidden} hidden lines` : "")}</span>
        {block.length > 0 && (
          <button
            className="hunk-stage"
            aria-disabled={lines.locked || undefined}
            onClick={() => {
              const next = marks.slice();
              for (const k of block) next[k] = on ? 0 : 1;
              stage(next);
            }}
          >
            {on ? "Unstage hunk" : "Stage hunk"}
          </button>
        )}
      </div>
    );
  }
  const half = (row, side) => {
    if (row === rows.EMPTY) return <div key={side} className="half blank" />;
    return (
      <div key={side} className={"half" + looks(row)} data-order={orderOf(row)}>
        {gutter(row, side)}
        <div className="clip">{words(row)}</div>
      </div>
    );
  };
  return (
    <>
      {searchBar}
      {actions}
      {notes.length > 0 && (
        <div className="notes">
          {notes.map((note) => (
            <span key={note}>{note}</span>
          ))}
        </div>
      )}
      <Rows
        key={split + ":" + settings.codeSize}
        boxRef={box}
        count={rows.length}
        className={"code" + (split ? " split" : "") + (selectable ? " selectable" : "") + (settings.signs ? " signs" : "")}
        style={{ "--tab": settings.tabSize }}
        height={rowHeight(settings)}
        memory={memory}
        place={id + ":" + source.key + (split ? ":split" : "") + ":" + settings.codeSize}
        reveal={current && place.get(current.row)}
        tabIndex={0}
        role="region"
        aria-label={"Diff of " + name}
        onPointerDown={startDrag}
        onContextMenu={lineMenu}
        onWheel={
          split
            ? (e) => {
                const x = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
                if (x && bar.current) bar.current.scrollLeft += x;
              }
            : undefined
        }
      >
        {(i) => {
          const row = rows.left[i];
          if (row < 0) return foldRow(i, rows.folds[-row - 1]);
          if (split)
            return (
              <div key={i} className="line both">
                {half(row, "old")}
                {half(rows.right[i], "new")}
              </div>
            );
          return (
            <div key={i} className={"line" + looks(row)} data-order={orderOf(row)}>
              {parsed.kinds[row] !== NOTE && [gutter(row, "old"), gutter(row, "new")]}
              {words(row)}
            </div>
          );
        }}
      </Rows>
      {split && parsed.widest > 60 && (
        <div className="slide" ref={bar} tabIndex={-1} onScroll={(e) => slide(e.currentTarget.scrollLeft)}>
          <div style={{ width: `calc(50% + ${Math.min(parsed.widest, 5000)}ch)` }} />
        </div>
      )}
    </>
  );
}
