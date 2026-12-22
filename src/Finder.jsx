// A search field above a list. Arrows walk through the list, Enter takes the first match.
export function Finder({ label, query, setQuery, children }) {
  function keys(e) {
    const items = [...e.currentTarget.querySelectorAll("[data-item]")];
    const at = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") items[Math.min(at + 1, items.length - 1)]?.focus();
    else if (e.key === "ArrowUp" && at > 0) items[at - 1].focus();
    else if (e.key === "ArrowUp") e.currentTarget.querySelector("input").focus();
    else if (e.key === "Enter" && e.target.tagName === "INPUT") items[0]?.click();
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
          e.target.nextElementSibling.scrollTop = 0;
        }}
      />
      <div className="options">{children}</div>
    </div>
  );
}

export function Option({ icon, name, note, current, disabled, onClick, children }) {
  return (
    <button
      data-item=""
      className={"option" + (current ? " current" : "")}
      aria-current={current ? "true" : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span className="names">
        <b title={name}>{name}</b>
        {note && <small>{note}</small>}
      </span>
      {children}
    </button>
  );
}
