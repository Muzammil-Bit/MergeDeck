import { type ComponentProps, type ReactNode, type SyntheticEvent, useContext, useId, useRef, useState } from "react";
import { Dialog as Base } from "@base-ui/react/dialog";
import { problem } from "../data/repo";
import { getSettings, setSettings } from "../data/settings";
import { Presence, deafWhen } from "../ui/presence";
import Avatar from "../ui/Avatar";
import Select from "../ui/Select";
import Slider from "../ui/Slider";
import type { Work } from "../data/api";
import type { Client, FormConfig, FormField, FormOption, FormValue, Next, Problem } from "../types";

// The frame around every dialog.
// With a `look` of its own a dialog also places its title.
export const Title = Base.Title;
// `initialFocus` can answer false when something inside takes the focus itself, or "dialog" to light nothing up.
// `finalFocus` can answer false when what comes next takes the focus itself.
export function Frame({
  title,
  close,
  wide,
  look,
  initialFocus,
  finalFocus,
  children,
}: {
  title?: string;
  close: () => void;
  wide?: boolean;
  look?: string;
  initialFocus?: () => boolean | "dialog";
  finalFocus?: () => boolean;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { closing, gone, swap, over } = useContext(Presence);
  // Start in the first text field. Without one, on the button that does the thing.
  const first = () => {
    const wish = initialFocus?.() ?? true;
    if (wish === "dialog") return box.current;
    return (
      wish &&
      (box.current?.querySelector<HTMLElement>("input:not([type=checkbox], [type=radio], [aria-hidden]), textarea") ??
        box.current?.querySelector<HTMLElement>(".primary:enabled") ??
        true)
    );
  };
  return (
    <Base.Root
      open={!closing}
      onOpenChange={(open, { event }) => {
        // Moving the window is no answer to the dialog.
        if (!open && !(event.target instanceof Element && event.target.closest(".titlebar"))) close();
      }}
      onOpenChangeComplete={(open) => !open && gone?.()}
    >
      <Base.Portal>
        <Base.Backdrop forceRender={over} className={"backdrop" + (swap ? " swap" : "") + (over ? " over" : "")} />
        <Base.Popup
          ref={box}
          // A click on a button focuses the dialog instead on macOS. A menu or dialog on top gives the focus back when it closes.
          // Without this it would go to the first field in here.
          tabIndex={0}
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

export function Field({ label, hint, picks, children }: { label?: string; hint?: string; /** It holds a `Select`. */ picks?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="field">
      <label id={id + "-label"} htmlFor={picks ? undefined : id}>
        {label}
      </label>
      {children(id)}
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function Text({
  label,
  hint,
  ...props
}: { label: string; hint?: string; onChange: (value: string) => void } & Omit<ComponentProps<"input">, "onChange">) {
  return (
    <Field label={label} hint={hint}>
      {(id) => <input id={id} spellCheck={false} autoComplete="off" {...props} onChange={(e) => props.onChange(e.target.value)} />}
    </Field>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label?: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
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

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label?: string;
  value: T;
  options: (FormOption & { value: T })[];
  onChange: (value: T) => void;
}) {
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

/** A few short options side by side. Only the chosen one explains itself. */
export function Segments<T extends string>({ value, options, onChange }: { value: T; options: (FormOption & { value: T })[]; onChange: (value: T) => void }) {
  const name = useId();
  const hint = options.find((option) => option.value === value)?.hint;
  return (
    <div className="segments">
      <Slider picked={value} role="radiogroup">
        {options.map((option) => (
          <label key={option.value}>
            <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.label}
          </label>
        ))}
      </Slider>
      {hint && <small>{hint}</small>}
    </div>
  );
}

/** Repositories to switch on and off. The value has the ids of those that are on. */
function Repos({ value, options, onChange }: { value: string; options: FormOption[]; onChange: (value: string) => void }) {
  const on = value.split(" ").filter(Boolean);
  return (
    <div className="repo-chips" role="group" aria-label="Repositories">
      {options.map(({ value: id, label, hint, repo }) => (
        <label key={id} title={hint}>
          <input type="checkbox" checked={on.includes(id)} onChange={(e) => onChange(options.map((o) => o.value).filter((v) => (v === id ? e.target.checked : on.includes(v))).join(" "))} />
          {repo && <Avatar repo={repo} size={16} />}
          {label}
        </label>
      ))}
    </div>
  );
}

// A finished address needs no more help.
function matching(picks: FormOption[] = [], typed: string) {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || typed.includes("://")) return [];
  return picks.filter((pick) => words.every((word) => pick.label.toLowerCase().includes(word))).slice(0, 6);
}

// Every type of field has its own type of value. The form starts all of them with a fitting one.
function Input({
  field,
  value: held,
  set,
  client,
}: {
  field: FormField;
  value: FormValue;
  set: (value: FormValue, picked?: boolean) => void;
  client: Client;
}) {
  const { type = "text", label, hint, options = [], placeholder } = field;
  if (type === "check") return <Toggle label={label} hint={hint} checked={!!held} onChange={set} />;
  const value = held as string;
  if (type === "choice") return <Choice label={label} value={value} options={options} onChange={set} />;
  if (type === "segments") return <Segments value={value} options={options} onChange={set} />;
  if (type === "repos") return <Repos value={value} options={options} onChange={set} />;
  return (
    <Field label={label} hint={hint} picks={type === "select"}>
      {(id) =>
        type === "select" ? (
          <Select id={id} value={value} options={options} onChange={set} />
        ) : type === "long" ? (
          <textarea id={id} rows={field.rows ?? 4} placeholder={placeholder} value={value} onChange={(e) => set(e.target.value)} />
        ) : type === "folder" ? (
          <span className="with-button">
            <input id={id} placeholder={placeholder} value={value} onChange={(e) => set(e.target.value)} />
            <button
              type="button"
              className="plain"
              onClick={async () => {
                const folder = await client.pickFolder?.(field.title ?? "Choose a folder");
                if (folder) set(folder, true);
              }}
            >
              Choose…
            </button>
          </span>
        ) : (
          <>
            <input
              id={id}
              type={type}
              placeholder={placeholder}
              spellCheck={false}
              autoComplete="off"
              value={value}
              onFocus={(e) => field.select && e.target.select()}
              onChange={(e) => set(e.target.value)}
            />
            {matching(field.picks, value).map((pick) => (
              <button type="button" key={pick.value} className="option" title={pick.value} onClick={() => set(pick.value)}>
                <span className="names">
                  <b>{pick.label}</b>
                </span>
                {pick.hint && <span className="meta">{pick.hint}</span>}
              </button>
            ))}
          </>
        )
      }
    </Field>
  );
}

// A question with an optional form. While its action runs it shows the progress,
// and an error keeps it open so nothing has to be typed again.
export function Form({ config, close, client }: { config: FormConfig; close: (next?: Next) => void; client: Client }) {
  const { title, text, fields = [], confirm = "OK", cancel = "Cancel", danger, remember, wide } = config;
  const [values, setValues] = useState<Record<string, FormValue>>(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ""])));
  const [silent, setSilent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ReactNode>(null);
  const [error, setError] = useState<Problem | null>(null);
  const running = useRef<Work<Next> | null>(null);
  const invalid = config.validate?.(values);
  async function submit(e?: SyntheticEvent) {
    e?.preventDefault();
    if (busy || invalid) return;
    setBusy(true);
    setError(null);
    try {
      const work = config.run?.(values, setProgress);
      running.current = work ?? null;
      const next = await work;
      if (silent) setSettings({ silent: { ...getSettings().silent, [remember!]: true } });
      close(next);
    } catch (e) {
      const found = problem(e);
      if (found.code === "cancelled") return close();
      setError(found);
      setBusy(false);
      setProgress(null);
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
                  const next: Record<string, FormValue> = { ...all, [field.name]: value };
                  return { ...next, ...(field.change?.(value, next, picked) as Record<string, FormValue> | undefined) };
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
