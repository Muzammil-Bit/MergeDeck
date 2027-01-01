import { useState } from "react";
import { GitBranchPlus, X } from "lucide-react";
import { Frame, Title } from "./Dialog";
import { useSaving } from "./saving";
import Slider from "../ui/Slider";
import type { ViewArgs, ViewProps } from "../types";

// The name is the only thing to think about, so everything else stays small.
export default function NewBranch({ act, repo, commit, starts, taken, close }: Pick<ViewProps, "act" | "close"> & ViewArgs["newBranch"]) {
  const [name, setName] = useState("");
  const [base, setBase] = useState(starts[0].value);
  const exists = taken.includes(name);
  const { busy, error, clear, submit } = useSaving(
    async () => {
      const blocked = await act.switchTo([repo.id], name, { create: true, base: commit?.hash ?? (base || null) });
      if (blocked.length) throw blocked[0].reason;
    },
    close,
    !!name && !exists,
  );
  const dismiss = () => !busy && close();
  return (
    <Frame look="new-branch" close={dismiss}>
      <header>
        <GitBranchPlus />
        <Title>New branch</Title>
        <button type="button" className="icon" aria-label="Close" title="Close" disabled={busy} onClick={dismiss}>
          <X />
        </button>
      </header>
      <form onSubmit={submit}>
        <input
          aria-label="Branch name"
          placeholder="feature/new-idea"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          value={name}
          // Git allows no spaces, so they turn into dashes while typing.
          onChange={(e) => {
            setName(e.target.value.trimStart().replace(/\s+/g, "-"));
            clear();
          }}
        />
        {(exists || error) && <p role="alert">{exists ? `${name} already exists.` : error}</p>}
        <footer>
          <span className="from">
            <span>From</span>
            {commit || starts.length < 2 ? (
              <b title={commit?.title ?? starts[0].label}>{commit?.title ?? starts[0].label}</b>
            ) : (
              <Slider picked={base} className="modes" role="group" aria-label="Start from">
                {starts.map(({ value, label }) => (
                  <button key={value} type="button" title={label} aria-pressed={base === value} disabled={busy} onClick={() => setBase(value)}>
                    {label}
                  </button>
                ))}
              </Slider>
            )}
          </span>
          <button className="primary" disabled={busy || !name || exists} aria-busy={busy}>
            <span>{busy ? "Creating…" : "Create branch"}</span>
          </button>
        </footer>
      </form>
    </Frame>
  );
}
