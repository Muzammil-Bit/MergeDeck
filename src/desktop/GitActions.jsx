import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  Cloud,
  ArrowUp,
  ArrowDown,
  Download,
  Check,
  ChevronDown,
  GitBranch,
  X,
} from "lucide-react";
import { client } from "./client";
import { cache } from "./cache";

function RemotePanel({ repo, busy, perform }) {
  const [names, setNames] = useState(null);
  const [remote, setRemote] = useState("");
  const [failure, setFailure] = useState("");
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    client.remotes(repo.id).then(
      (list) => {
        setNames(list);
        setRemote(list.includes("origin") ? "origin" : (list[0] ?? ""));
      },
      (e) => setFailure(String(e)),
    );
  }, [repo.id]);
  useEffect(() => setConfirm(false), [repo.branch, remote]);
  if (failure) return <p role="alert">{failure}</p>;
  if (!names) return <p>Loading remotes…</p>;
  if (!names.length) return <p>This repository has no configured remotes.</p>;
  const target = remote + "/" + repo.branch;
  const detached = repo.branch === "—" || repo.branch.startsWith("HEAD (");
  function run(action, message) {
    setConfirm(false);
    perform(() => client.sync(repo.id, action, remote, repo.branch), message);
  }
  return (
    <div className="remote-panel">
      <label>
        Remote
        <select
          aria-label="Remote"
          value={remote}
          disabled={busy}
          onChange={(e) => setRemote(e.target.value)}
        >
          {names.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>
      {busy ? (
        <p aria-live="polite">Waiting for Git… You can close this window.</p>
      ) : confirm ? (
        <>
          <p>
            Push commits from <strong>{repo.branch}</strong> to{" "}
            <strong>{target}</strong>?
          </p>
          <div className="remote-confirm">
            <button onClick={() => setConfirm(false)}>Cancel</button>
            <button onClick={() => run("push", "Pushed to " + target)}>
              Push commits
            </button>
          </div>
        </>
      ) : (
        <>
          <button onClick={() => run("fetch", "Fetched " + remote)}>
            <Download />
            Fetch<span>Update remote refs</span>
          </button>
          <button
            disabled={detached}
            onClick={() => run("pull", "Pulled from " + target)}
          >
            <ArrowDown />
            Pull<span>Fast-forward from {target}</span>
          </button>
          <button disabled={detached} onClick={() => setConfirm(true)}>
            <ArrowUp />
            Push…<span>To {target}</span>
          </button>
          {detached && <p>Switch to a local branch to pull or push.</p>}
        </>
      )}
    </div>
  );
}

export default function GitActions({ repo, update, notify, refresh }) {
  const [remoteMode, setRemoteMode] = useState(false);
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  async function showBranches() {
    setRemoteMode(false);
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
      notify("Git operation failed in " + repo.name);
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
      <span className="grow" />
      <button
        className="tool"
        title="Fetch, pull or push"
        aria-label={"Remotes for " + repo.name}
        disabled={repo.pending}
        onClick={() => {
          setError("");
          setRemoteMode(true);
          setOpen(true);
        }}
      >
        <Cloud />
      </button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="cover" />
          <Dialog.Content
            className="finder editor git-actions"
            aria-describedby={undefined}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="operation-title">
              <Dialog.Title>
                {remoteMode ? "Remote operations" : "Switch branch"}
              </Dialog.Title>
              <Dialog.Close className="tool" aria-label="Close">
                <X />
              </Dialog.Close>
            </div>
            <p>
              {repo.name} · {repo.branch}
            </p>
            {error && <p role="alert">{error}</p>}
            {remoteMode ? (
              <RemotePanel repo={repo} busy={busy} perform={perform} />
            ) : (
              <>
                <input
                  autoFocus
                  placeholder="Find a local branch"
                  aria-label="Find a local branch"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />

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
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
