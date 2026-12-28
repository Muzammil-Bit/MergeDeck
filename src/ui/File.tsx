import type { ReactNode } from "react";
import { kindOf } from "../data/repo";

export function Path({ name }: { name: string }) {
  const cut = name.lastIndexOf("/", name.length - 2) + 1;
  return (
    <span className="path">
      <i>{name.slice(0, cut)}</i>
      <span>{name.slice(cut)}</span>
    </span>
  );
}

// Shows why a row is in the list.
export function mark(text: string, find: string): ReactNode {
  const at = find ? text.toLowerCase().indexOf(find.toLowerCase()) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + find.length)}</mark>
      {text.slice(at + find.length)}
    </>
  );
}

/** In a list the name comes first, because that is what people look for. */
export function FileName({ name, find = "" }: { name: string; find?: string }) {
  const cut = name.lastIndexOf("/", name.length - 2) + 1;
  const last = cut > 1 ? name.lastIndexOf("/", cut - 2) + 1 : 0;
  return (
    <span className="path first">
      <span>{mark(name.slice(cut), find)}</span>
      {cut > 0 && (
        <i>
          {/* The last folder tells files apart, so the ones above it are left out first. One that does not fit is left out as well. */}
          {last > 0 && <span className="above">{mark(name.slice(0, last), find)}</span>}
          {last > 0 && <span className="cut">…/</span>}
          <span>{mark(name.slice(last, cut - 1), find)}</span>
        </i>
      )}
    </span>
  );
}

const letters = { Modified: "M", New: "A", Deleted: "D", Renamed: "R", Conflict: "!" };

/** What happened to a file, in the letters Git uses. */
export function Kind({ code }: { code: string }) {
  const kind = kindOf(code);
  return (
    <em className={kind.toLowerCase()} role="img" aria-label={kind} title={kind}>
      {letters[kind]}
    </em>
  );
}
