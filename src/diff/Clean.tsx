import { useEffect, useState } from "react";
import { Archive, ArrowDown, ArrowDownUp, ArrowUp, Check, CloudAlert, Code, Folder, GitCommitHorizontal, Globe, type LucideIcon, Plus, RefreshCw, SquareTerminal } from "lucide-react";
import { keys, showKey } from "../app/commands";
import { mac, windows } from "../data/platform";
import { isBusy, onGitHub, plural, tracking, webAddress, working } from "../data/repo";
import { showDate, useEditorName } from "../data/settings";
import { useFresh } from "../ui/fresh";
import { Person, tones } from "../ui/Avatar";
import type { Act, Client, Commit, Repo, Update } from "../types";

const folders = mac ? "Finder" : windows ? "Explorer" : "Files";
const hosts: Record<string, string> = { "github.com": "GitHub", "gitlab.com": "GitLab", "bitbucket.org": "Bitbucket", "dev.azure.com": "Azure" };

interface Now {
  icon: LucideIcon;
  title: string;
  text: string;
  /** Nothing is waiting, so the icon stays quiet. */
  calm?: boolean;
  button?: { text: string; run: () => unknown };
}

function describe(repo: Repo, act: Act, fresh: boolean): Now {
  // A repository is only clean once it was read.
  const status = repo.status!;
  const t = tracking(repo);
  if (status.unborn) return { icon: Plus, title: "Ready for the first commit", text: `Add some files to ${repo.name} and they show up here.` };
  if (status.operation) return { icon: GitCommitHorizontal, title: "Nothing left to commit", text: "Continue or stop in the column on the left." };
  if (t.ahead && t.behind)
    return {
      icon: ArrowDownUp,
      title: `${t.behind.toLocaleString()} to pull, ${t.ahead.toLocaleString()} to push`,
      text: `You and ${t.target} both have new commits.`,
      button: { text: "Pull and combine…", run: () => act.integrate(repo) },
    };
  if (t.behind) return { icon: ArrowDown, title: plural(t.behind, "commit") + " to pull", text: "From " + t.target, button: { text: "Pull", run: () => act.sync([repo], "pull") } };
  if (t.ahead) return { icon: ArrowUp, title: plural(t.ahead, "commit") + " to push", text: "To " + t.target, button: { text: "Push", run: () => act.sync([repo], "push") } };
  if (t.canSync && !t.published)
    return {
      icon: ArrowUp,
      title: "Not published yet",
      text: `${status.branch} is not on ${t.remote} yet.`,
      button: { text: "Publish branch", run: () => act.sync([repo], "publish") },
    };
  if (t.remote && repo.unchecked)
    return {
      icon: CloudAlert,
      title: "Could not look for new commits",
      text: `${repo.unchecked}${status.fetched ? ` Last checked ${showDate(status.fetched)}.` : ""}`,
      button: { text: "Try again", run: () => act.sync([repo], "fetch") },
    };
  const checked = !t.remote ? "" : fresh ? "Checked just now" : status.fetched ? "Checked " + showDate(status.fetched) : "Never checked";
  return {
    icon: Check,
    calm: true,
    title: t.published ? "Up to date" : "Nothing to commit",
    text: t.published ? checked : `Everything in ${repo.name} is committed. ${checked}`.trim(),
    // Asking again right away would find the same.
    button: t.remote && !fresh ? { text: "Fetch", run: () => act.sync([repo], "fetch") } : undefined,
  };
}

const MOST = 4;
const RECENT = 3;
// Going back to a repository that did not change shows its commits at once, without asking Git.
const kept = new Map<number, { key: string; commits: Commit[] }>();

/** The commits a pull would bring or a push would send. When nothing waits, the latest ones. */
function useCommits(client: Client, repo: Repo, calm?: boolean) {
  const { ahead, behind, target } = tracking(repo);
  const remote = "refs/remotes/" + target;
  const waits = !!(ahead || behind);
  const range = waits
    ? client.sample || (ahead && behind)
      ? null
      : behind
        ? { tip: remote, without: "HEAD" }
        : { tip: "HEAD", without: remote }
    : calm
      ? { tip: "HEAD", without: null }
      : null;
  const [found, setFound] = useState<{ key: string; commits: Commit[] }>();
  const key = range && [repo.id, range.tip, waits, ahead, behind, repo.status!.head].join();
  const known = [found, kept.get(repo.id)].find((one) => one?.key === key);
  useEffect(() => {
    if (!range || !key || (!waits && known)) return;
    let active = true;
    client.git("history", { id: repo.id, ...range, skip: 0, only: { search: null, file: null } }).then(
      ({ commits }) => {
        const next = { key, commits: commits.slice(0, waits ? MOST : RECENT) };
        kept.set(repo.id, next);
        if (active) setFound(next);
      },
      // The words above still say what matters.
      () => active && setFound((old) => (old?.key === key ? old : { key, commits: [] })),
    );
    return () => {
      active = false;
    };
    // The latest commits only change with the key. Waiting ones can also change on the remote.
  }, [key, waits && repo.seen]);
  if (!range) return [];
  // Empty rows hold the place, so nothing moves when the commits arrive.
  return known?.commits ?? Array.from({ length: waits ? Math.min(ahead + behind, MOST) : RECENT }, () => null);
}

/** With nothing to commit, the next step is usually to sync, or to go and work on the files. */
export default function Clean({ client, repo, act, update, sample }: { client: Client; repo: Repo; act: Act; update: Update; sample?: boolean }) {
  const editor = useEditorName("Editor");
  const now = describe(repo, act, useFresh(repo.checked));
  const { calm, button } = now;
  const commits = useCommits(client, repo, calm);
  const { syncing } = repo;
  const t = tracking(repo);
  const { remote, published } = t;
  const Icon = syncing ? RefreshCw : now.icon;
  const title = syncing ? working[syncing] : now.title;
  const text = syncing ? (repo.progress ?? (syncing === "fetch" ? `Looking for new commits on ${remote}.` : now.text)) : now.text;
  const status = repo.status!;
  const web = webAddress(repo);
  const host = web && (hosts[new URL(web).hostname] ?? "Website");
  const more = Math.max(t.ahead, t.behind) - MOST;
  const icon = (Symbol: LucideIcon, tone: string, size: number, spin?: boolean) => (
    <span className="avatar" aria-hidden="true" style={{ "--tone": tones[tone][1], "--size": size + "px" }}>
      <Symbol className={spin ? "spin" : undefined} />
    </span>
  );
  const tile = (Symbol: LucideIcon, tone: string, name: string, label: string, key: string, run: () => unknown) => (
    <button aria-label={label} title={`${label} (${showKey(key)})`} onClick={run}>
      {icon(Symbol, tone, 26)}
      <b>{name}</b>
      <kbd aria-hidden="true">{showKey(key)}</kbd>
    </button>
  );
  return (
    <div className="empty clean">
      <div className="now">
        {icon(Icon, calm ? "green" : "blue", 36, !!syncing)}
        <div role="status">
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        {button && (
          <button className={calm ? "plain" : "primary"} disabled={isBusy(repo) || !!repo.syncing} onClick={button.run}>
            <span>{button.text}</span>
          </button>
        )}
        {commits.length > 0 && (
          <ul className="waiting" aria-label={calm ? "Latest commits" : "Waiting commits"}>
            {commits.map((commit, i) =>
              commit ? (
                <li key={commit.hash} title={commit.title}>
                  <Person name={commit.author} email={commit.email} known={onGitHub(repo)} />
                  <span>{commit.title}</span>
                  <small>{showDate(commit.time)}</small>
                </li>
              ) : (
                <li key={i} aria-hidden="true" />
              ),
            )}
            {more > 0 && <li className="rest">and {plural(more, "more commit")}</li>}
          </ul>
        )}
      </div>
      <div className="tiles">
        {!sample && (
          <>
            {tile(Code, "blue", editor, "Open in " + editor, keys.editor, () => act.openEditor(repo))}
            {tile(Folder, "purple", folders, "Show in " + folders, keys.folder, () => act.reveal(repo))}
            {tile(SquareTerminal, "graphite", "Terminal", "Open in Terminal", keys.terminal, () => act.openTerminal(repo))}
            {host && tile(Globe, "green", host, host === "Website" ? "View on the web" : "View on " + host, keys.web, () => act.browse(repo, published ? { branch: status.branch } : {}))}
          </>
        )}
        {status.stashes > 0 &&
          tile(Archive, "yellow", status.stashes === 1 ? "1 stash" : `${status.stashes.toLocaleString()} stashes`, "Show stashes", keys.stashes, () => update(repo.id, { tab: "stash", stash: null }))}
      </div>
    </div>
  );
}
