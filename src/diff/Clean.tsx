import { useEffect, useState } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp, Check, CloudAlert, Code, Folder, GitCommitHorizontal, Globe, type LucideIcon, Plus, RefreshCw, SquareTerminal } from "lucide-react";
import { keys, showKey } from "../app/commands";
import { mac, windows } from "../data/platform";
import { isBusy, onGitHub, plural, tracking, webAddress, working } from "../data/repo";
import { showDate, useEditorName } from "../data/settings";
import { useFresh } from "../ui/fresh";
import { Person } from "../ui/Avatar";
import type { Act, Client, Commit, Repo } from "../types";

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
  const checked = !t.remote ? "" : fresh ? " Checked just now." : status.fetched ? ` Checked ${showDate(status.fetched)}.` : " Never checked.";
  return {
    icon: Check,
    calm: true,
    title: t.published ? "Up to date" : "Nothing to commit",
    text: (!t.published ? `Everything in ${repo.name} is committed.` : fresh ? `No new commits on ${t.target}.` : "Everything is committed and pushed.") + checked,
    // Asking again right away would find the same.
    button: t.remote && !fresh ? { text: "Fetch", run: () => act.sync([repo], "fetch") } : undefined,
  };
}

const MOST = 4;

/** The commits a pull would bring or a push would send. */
function useWaiting(client: Client, repo: Repo) {
  const { ahead, behind, target } = tracking(repo);
  const remote = "refs/remotes/" + target;
  const range = client.sample || !ahead === !behind ? null : behind ? { tip: remote, without: "HEAD" } : { tip: "HEAD", without: remote };
  const [found, setFound] = useState<{ key: string; commits: Commit[] } | null>(null);
  const key = range && [repo.id, range.tip, range.without, ahead, behind].join();
  useEffect(() => {
    if (!range || !key) return;
    let active = true;
    client.git("history", { id: repo.id, ...range, skip: 0, only: { search: null, file: null } }).then(
      ({ commits }) => active && setFound({ key, commits }),
      // The count above still says what matters.
      () => {},
    );
    return () => {
      active = false;
    };
  }, [key, repo.seen]);
  return found && found.key === key ? found.commits : [];
}

/** With nothing to commit, the next step is usually to sync, or to go and work on the files. */
export default function Clean({ client, repo, act, sample }: { client: Client; repo: Repo; act: Act; sample?: boolean }) {
  const waiting = useWaiting(client, repo);
  const editor = useEditorName("Editor");
  const now = describe(repo, act, useFresh(repo.checked));
  const { calm, button } = now;
  const { syncing } = repo;
  const t = tracking(repo);
  const { remote, published } = t;
  const Icon = syncing ? RefreshCw : now.icon;
  const title = syncing ? working[syncing] : now.title;
  const text = syncing ? (repo.progress ?? (syncing === "fetch" ? `Looking for new commits on ${remote}.` : now.text)) : now.text;
  const status = repo.status!;
  const web = webAddress(repo);
  const host = web && (hosts[new URL(web).hostname] ?? "the web");
  const tile = (Symbol: LucideIcon, label: string, key: string, run: () => unknown) => (
    <button onClick={run}>
      <Symbol />
      <span>{label}</span>
      <kbd aria-hidden="true">{showKey(key)}</kbd>
    </button>
  );
  return (
    <div className="empty clean">
      <div className="now">
        <span className={"sign" + (calm ? " calm" : "")}>
          <Icon className={syncing ? "spin" : undefined} />
        </span>
        <div role="status">
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        {button && (
          <button className={calm ? "plain" : "primary"} disabled={isBusy(repo) || !!repo.syncing} onClick={button.run}>
            <span>{button.text}</span>
          </button>
        )}
        {waiting.length > 0 && (
          <ul className="waiting">
            {waiting.slice(0, MOST).map((commit) => (
              <li key={commit.hash} title={commit.title}>
                <Person name={commit.author} email={commit.email} known={onGitHub(repo)} />
                <span>{commit.title}</span>
                <small>{showDate(commit.time)}</small>
              </li>
            ))}
            {waiting.length > MOST && <li>and {plural(Math.max(t.ahead, t.behind) - MOST, "more commit")}</li>}
          </ul>
        )}
      </div>
      <div className="tiles">
        {!sample && (
          <>
            {tile(Code, "Open in " + editor, keys.editor, () => act.openEditor(repo))}
            {tile(Folder, "Show in " + folders, keys.folder, () => act.reveal(repo))}
            {tile(SquareTerminal, "Open in Terminal", keys.terminal, () => act.openTerminal(repo))}
            {host && tile(Globe, "View on " + host, keys.web, () => act.browse(repo, published ? { branch: status.branch } : {}))}
          </>
        )}
      </div>
    </div>
  );
}
