import { useContext, useId, useRef, useState } from "react";
import { Dialog as Base } from "@base-ui/react/dialog";
import RepoPicks from "../RepoPicks";
import { problem } from "../repo";
import { getSettings, setSettings } from "../settings";
import { Presence, deafWhen } from "./presence";

// The frame around every dialog.
// With a `look` of its own a dialog also places its title.
export const Title = Base.Title;
// `finalFocus` can answer false when what comes next takes the focus itself.
export function Frame({ title, close, wide, look, finalFocus, children }) {
  const box = useRef(null);
  const { closing, gone, swap, over } = useContext(Presence);
  // Start in the first text field. Without one, on the button that does the thing.
  const first = () =>
    box.current?.querySelector("input:not([type=checkbox], [type=radio]), textarea") ??
    box.current?.querySelector(".primary:enabled") ??
    true;
  return (
    <Base.Root open={!closing} onOpenChange={(open) => !open && close()} onOpenChangeComplete={(open) => !open && gone?.()}>
      <Base.Portal>
        <Base.Backdrop forceRender={over} className={"backdrop" + (swap ? " swap" : "") + (over ? " over" : "")} />
        <Base.Popup
          ref={box}
          inert={closing}
          {...deafWhen(closing)}
          initialFocus={first}
          finalFocus={finalFocus}
          className={"dialog" + (wide ? " wide" : "") + (look ? " " + look : "")}
        >
          {!look && <Title className="dialog-title">{title}</Title>}
          {children}
        </Base.Popup>
      </Base.Portal>
    </Base.Root>
  );
}

export function Field({ label, hint, children }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function Text({ label, hint, ...props }) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <input id={id} spellCheck={false} autoComplete="off" {...props} onChange={(e) => props.onChange(e.target.value)} />}
    </Field>
  );
}

export function Toggle({ label, hint, checked, onChange, disabled }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

export function Choice({ label, value, options, onChange }) {
  const name = useId();
  return (
    <fieldset className="choice">
      {label && <legend>{label}</legend>}
      {options.map((option) => (
        <label key={option.value} className="toggle">
          <input
            type="radio"
            name={name}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
          />
          <span>
            {option.label}
            {option.hint && <small>{option.hint}</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function Input({ field, value, set, client }) {
  const { type = "text", label, hint, options, placeholder } = field;
  if (type === "check") return <Toggle label={label} hint={hint} checked={value} onChange={set} />;
  if (type === "choice") return <Choice label={label} value={value} options={options} onChange={set} />;
  if (type === "repos")
    return (
      <fieldset className="choice">
        <legend>{label}</legend>
        <div className="group picks">
          <RepoPicks {...field} value={value} onChange={set} />
        </div>
      </fieldset>
    );
  return (
    <Field label={label} hint={hint}>
      {(id) =>
        type === "select" ? (
          <select id={id} value={value} onChange={(e) => set(e.target.value)}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : type === "long" ? (
          <textarea id={id} rows={field.rows ?? 4} placeholder={placeholder} value={value} onChange={(e) => set(e.target.value)} />
        ) : type === "folder" ? (
          <span className="with-button">
            <input id={id} placeholder={placeholder} value={value} onChange={(e) => set(e.target.value)} />
            <button
              type="button"
              className="plain"
              onClick={async () => {
                const folder = await client.pickFolder(field.title ?? "Choose a folder");
                if (folder) set(folder, true);
              }}
            >
              Choose…
            </button>
          </span>
        ) : (
          <input
            id={id}
            type={type}
            list={field.suggestions && id + "-list"}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            value={value}
            onFocus={(e) => field.select && e.target.select()}
            onChange={(e) => set(e.target.value)}
          />
        )
      }
    </Field>
  );
}

// A question with an optional form. While its action runs it shows the progress,
// and an error keeps it open so nothing has to be typed again.
export function Form({ config, close, client }) {
  const { title, text, fields = [], confirm = "OK", cancel = "Cancel", danger, remember, wide } = config;
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ""])));
  const [silent, setSilent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState(null);
  const running = useRef(null);
  const invalid = config.validate?.(values);
  async function submit(e) {
    e?.preventDefault();
    if (busy || invalid) return;
    setBusy(true);
    setError(null);
    try {
      const work = config.run?.(values, setProgress);
      running.current = work;
      const next = await work;
      if (silent) setSettings({ silent: { ...getSettings().silent, [remember]: true } });
      close(next);
    } catch (e) {
      const found = problem(e);
      if (found.code === "cancelled") return close();
      setError(found);
      setBusy(false);
      setProgress("");
    }
  }
  const dismiss = () => {
    if (busy && running.current?.cancel) return running.current.cancel();
    if (busy) return;
    config.dismissed?.();
    close();
  };
  return (
    <Frame title={title} close={dismiss} wide={wide}>
      <form onSubmit={submit}>
        {text && <div className="dialog-text">{text}</div>}
        {fields
          .filter((f) => !f.when || f.when(values))
          .map((field) => (
            <Input
              key={field.name}
              field={field}
              client={client}
              value={values[field.name]}
              set={(value, picked) =>
                setValues((all) => {
                  const next = { ...all, [field.name]: value };
                  return { ...next, ...field.change?.(value, next, picked) };
                })
              }
            />
          ))}
        {remember && <Toggle label="Do not ask again" checked={silent} onChange={setSilent} />}
        {error && (
          <div role="alert">
            <p>{error.text}</p>
            {config.help?.(error)}
          </div>
        )}
        {busy && progress && <small className="progress">{progress}</small>}
        <div className="buttons">
          {invalid && invalid !== true && <small>{invalid}</small>}
          {cancel && (
            <button type="button" className="plain" disabled={busy && !running.current?.cancel} onClick={dismiss}>
              {cancel}
            </button>
          )}
          <button className={"primary" + (danger ? " danger" : "")} disabled={busy || !!invalid} aria-busy={busy}>
            <span>{busy ? (config.working ?? "Working…") : confirm}</span>
          </button>
        </div>
      </form>
    </Frame>
  );
}
