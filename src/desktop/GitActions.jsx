import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronDown, GitBranch, X } from "lucide-react";
import { client } from "./client";
import { cache } from "./cache";

export default function GitActions({ repo, update, notify, refresh }) {
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  async function showBranches() {
    setOpen(true);
    setBranches(null);
    setQuery("");
    setError("");
    try {
      setBranches(await client.branches(repo.id));
    } catch (e) {
      setError(String(e));
    }
  }
  async function perform(action, message) {
    if (repo.pending || busy) return;
    setBusy(true);
    setError("");
    update({ pending: true, failure: null });
    try {
      await action();
      setOpen(false);
      notify(message);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      update({ pending: false });
      cache.invalidate(repo.id);
      refresh();
    }
  }
  const matches = branches?.filter((name) =>
    name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <>
      <button
        className="branch"
        title={repo.path}
        aria-label={"Switch branch for " + repo.name}
        disabled={repo.pending}
        onClick={showBranches}
      >
        <GitBranch />
        <span>{repo.branch}</span>
        <ChevronDown />
      </button>
      <Dialog.Root
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="cover" />
          <Dialog.Content
            className="finder editor git-actions"
            aria-describedby={undefined}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="operation-title">
              <Dialog.Title>Switch branch</Dialog.Title>
              <Dialog.Close className="tool" aria-label="Close" disabled={busy}>
                <X />
              </Dialog.Close>
            </div>
            <p>
              {repo.name} · {repo.branch}
            </p>
            <input
              autoFocus
              placeholder="Find a local branch"
              aria-label="Find a local branch"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {error && <p role="alert">{error}</p>}
            {!branches && !error && <p>Loading branches…</p>}
            {matches?.length === 0 && <p>No matching local branches</p>}
            <div className="branch-list">
              {matches?.map((name) => (
                <button
                  key={name}
                  disabled={busy || name === repo.branch}
                  onClick={() =>
                    perform(
                      () => client.switchBranch(repo.id, name),
                      "Switched to " + name,
                    )
                  }
                >
                  <GitBranch />
                  <span>{name}</span>
                  {name === repo.branch && <Check />}
                </button>
              ))}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
