import type { ReactNode } from "react";
import { SquareArrowRight, SquareDot, SquareMinus, SquarePlus, TriangleAlert } from "lucide-react";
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
  return (
    <span className="path first">
      <span>{mark(name.slice(cut), find)}</span>
      {cut > 0 && <i>{mark(name.slice(0, cut - 1), find)}</i>}
    </span>
  );
}

const symbols = {
  Modified: SquareDot,
  New: SquarePlus,
  Deleted: SquareMinus,
  Renamed: SquareArrowRight,
  Conflict: TriangleAlert,
};

/** What happened to a file. The shapes differ too, so nobody has to tell the colours apart. */
export function Kind({ code }: { code: string }) {
  const kind = kindOf(code);
  const Symbol = symbols[kind];
  return (
    <em className={kind.toLowerCase()} role="img" aria-label={kind} title={kind}>
      <Symbol />
    </em>
  );
}
