import { Archive, ArrowDown, ArrowDownUp, ArrowUp, Check, CloudAlert, Code, Folder, GitCommitHorizontal, GitPullRequest, Globe, type LucideIcon, Plus, RefreshCw, SquareTerminal } from "lucide-react";
import { keys, showKey } from "../app/commands";
import { hostOf, isBusy, plural, tracking, webAddress, working } from "../data/repo";
import { showDate, useEditorName } from "../data/settings";
import { useFresh } from "../ui/fresh";
import type { Act, Repo, Update } from "../types";

const { platform } = navigator;
const folders = platform.startsWith("Mac") ? "Finder" : platform.startsWith("Win") ? "Explorer" : "Files";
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

/** With nothing to commit, the next step is usually to sync, or to go and work on the files. */
export default function Clean({ repo, act, update, sample }: { repo: Repo; act: Act; update: Update; sample?: boolean }) {
  const editor = useEditorName("Editor");
  const now = describe(repo, act, useFresh(repo.checked));
  const { calm, button } = now;
  const { syncing } = repo;
  const { remote } = tracking(repo);
  const Icon = syncing ? RefreshCw : now.icon;
  const title = syncing ? working[syncing] : now.title;
  const text = syncing ? (repo.progress ?? (syncing === "fetch" ? `Looking for new commits on ${remote}.` : now.text)) : now.text;
  const status = repo.status!;
  const web = webAddress(repo);
  const host = web && (hosts[new URL(web).hostname] ?? "Website");
  const { published } = tracking(repo);
  const tile = (Symbol: LucideIcon, name: string, label: string, key: string, run: () => unknown) => (
    <button aria-label={label} title={label} onClick={run}>
      <Symbol />
      <span>{name}</span>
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
      </div>
      <div className="tiles">
        {!sample && (
          <>
            {tile(Code, editor, "Open in " + editor, keys.editor, () => act.openEditor(repo))}
            {tile(Folder, folders, "Show in " + folders, keys.folder, () => act.reveal(repo))}
            {tile(SquareTerminal, "Terminal", "Open in Terminal", keys.terminal, () => act.openTerminal(repo))}
            {hostOf(repo) && tile(GitPullRequest, "Pull requests", "Show pull requests", keys.pulls, () => act.openView("pulls"))}
            {host && tile(Globe, host, "View on the web", keys.web, () => act.browse(repo, published ? { branch: status.branch } : {}))}
          </>
        )}
        {status.stashes > 0 &&
          tile(Archive, status.stashes === 1 ? "1 stash" : `${status.stashes.toLocaleString()} stashes`, "Show stashes", keys.stashes, () => update(repo.id, { tab: "stash", stash: null }))}
      </div>
    </div>
  );
}
