import type { KeyboardEvent, PointerEvent, ReactNode } from "react";

// A search field above a list. Arrows walk through the list, Enter takes the first match.
export function Finder({
  label,
  query,
  setQuery,
  children,
}: {
  label: string;
  query: string;
  setQuery: (query: string) => void;
  children: ReactNode;
}) {
  function keys(e: KeyboardEvent<HTMLElement>) {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-item]")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") items[Math.min(at + 1, items.length - 1)]?.focus();
    else if (e.key === "ArrowUp" && at > 0) items[at - 1].focus();
    else if (e.key === "ArrowUp") e.currentTarget.querySelector("input")!.focus();
    else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") items[0]?.click();
    else return;
    e.preventDefault();
  }
  return (
    <div className="finder" onKeyDown={keys}>
      <input
        autoFocus
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          // The best match comes first, so show the start of the new list.
          e.target.nextElementSibling!.scrollTop = 0;
        }}
      />
      <div className="options">{children}</div>
    </div>
  );
}

// A tooltip that repeats what can be read anyway only covers the rows around it.
function nameWhenCut({ target }: PointerEvent) {
  if (!(target instanceof HTMLElement)) return;
  if (target.scrollWidth > target.clientWidth) target.title = target.textContent;
  else target.removeAttribute("title");
}

export function Option({
  icon,
  name,
  note,
  title,
  current,
  disabled,
  onClick,
  children,
}: {
  icon?: ReactNode;
  name: string;
  note?: ReactNode;
  title?: string;
  current?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      data-item=""
      className={"option" + (current ? " current" : "")}
      title={title}
      aria-current={current ? "true" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span className="names" onPointerOver={title ? undefined : nameWhenCut}>
        <b>{name}</b>
        {note && <small>{note}</small>}
      </span>
      {children}
    </button>
  );
}
