import { type SyntheticEvent, useEffect, useState } from "react";
import { Choice, Frame } from "./Dialog";
import { plural, problem } from "../data/repo";
import { labelOf, refOf } from "../app/actions";
import type { Comparison } from "../data/api";
import type { MergeKind, ViewArgs, ViewProps } from "../types";

// Merge another branch or rebase onto it. It says beforehand what will happen and where it will stop.
export default function Merge({
  client,
  act,
  repo,
  branch,
  how: first,
  perform,
  statusOf,
  notify,
  close,
}: Pick<ViewProps, "client" | "act" | "perform" | "statusOf" | "notify" | "close"> & ViewArgs["merge"]) {
  const [state, setState] = useState<Comparison | null>(null);
  const [how, setHow] = useState<MergeKind>(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = refOf(branch);
  const name = labelOf(branch);
  const current = repo.status!.branch;
  useEffect(() => {
    let active = true;
    client.git("compare", { id: repo.id, other: ref }).then(
      (found) => active && setState(found),
      (e) => active && setError(problem(e).text),
    );
    return () => {
      active = false;
    };
  }, []);
  async function run(e: SyntheticEvent) {
    e.preventDefault();
    if (busy || !state?.behind) return;
    setBusy(true);
    setError(null);
    try {
      await perform(repo.id, () =>
        how === "rebase"
          ? client.git("rebase", { id: repo.id, onto: ref })
          : client.git("merge", { id: repo.id, other: ref, squash: how === "squash" }),
      );
      close();
      if (!act.showConflicts(repo.id) && !statusOf(repo.id)?.operation)
        notify(how === "rebase" ? `Rebased ${current} onto ${name}` : `Merged ${name} into ${current}`);
    } catch (e) {
      setError(problem(e).text);
      setBusy(false);
    }
  }
  return (
    <Frame title={how === "rebase" ? `Rebase ${current} onto ${name}` : `Merge ${name} into ${current}`} close={() => !busy && close()}>
      <form onSubmit={run}>
        <Choice
          value={how}
          onChange={setHow}
          options={[
            { value: "merge", label: "Merge", hint: "Keep all commits and add a merge commit." },
            { value: "squash", label: "Squash and merge", hint: "Add everything as one new commit." },
            { value: "rebase", label: "Rebase", hint: `Put the commits of ${current} on top of ${name}.` },
          ]}
        />
        <div className="dialog-text preview" aria-live="polite">
          {!state ? (
            !error && <span className="late">Checking for conflicts…</span>
          ) : !state.behind ? (
            `${current} already has everything from ${name}.`
          ) : (
            <>
              <p>
                {plural(state.behind, "new commit")} from {name}.{" "}
                {how === "rebase"
                  ? `${plural(state.ahead, "commit")} of ${current} will be written again.`
                  : !state.conflicts.length && "No conflicts."}
              </p>
              {state.conflicts.length > 0 && (
                <>
                  <p className="warn">
                    {plural(state.conflicts.length, "file")} {how === "rebase" ? "may" : "will"} have conflicts. You resolve them in the next step:
                  </p>
                  <ul className="names-list">
                    {state.conflicts.slice(0, 6).map((file) => (
                      <li key={file}>{file}</li>
                    ))}
                    {state.conflicts.length > 6 && <li>and {state.conflicts.length - 6} more</li>}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
        {error && <div role="alert">{error}</div>}
        <div className="buttons">
          <button type="button" className="plain" disabled={busy} onClick={() => close()}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !state?.behind} aria-busy={busy}>
            <span>{busy ? "Working…" : { merge: "Merge", squash: "Squash and merge", rebase: "Rebase" }[how]}</span>
          </button>
        </div>
      </form>
    </Frame>
  );
}
