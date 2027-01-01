import { Archive, ArrowDown, ArrowDownUp, ArrowUp, Check, CloudUpload, Code, Folder, Globe, LoaderCircle, type LucideIcon, RefreshCw, SquareTerminal } from "lucide-react";
import { keys, showKey } from "../app/commands";
import { mac, windows } from "../data/platform";
import { isBusy, plural, tracking, webAddress, working } from "../data/repo";
import { showDate, useEditorName } from "../data/settings";
import type { Act, Repo, Update } from "../types";

const folders = mac ? "Finder" : windows ? "Explorer" : "Files";
const hosts: Record<string, string> = { "github.com": "GitHub", "gitlab.com": "GitLab", "bitbucket.org": "Bitbucket", "dev.azure.com": "Azure" };

interface Now {
  /** Only when the key cannot say what is going on. */
  title?: string;
  text?: string;
  /** What the big key says. Without `run` there is nothing left to do. */
  step?: { icon: LucideIcon; text: string; count?: { behind?: number; ahead?: number }; hint?: string; run?: () => unknown };
}

function describe(repo: Repo, act: Act): Now {
  // A repository is only clean once it was read.
  const status = repo.status!;
  const t = tracking(repo);
  const { ahead, behind } = t;
  if (status.unborn) return { title: "No commits yet", text: `Add some files to ${repo.name} and they show up here.` };
  if (status.operation) return { title: "Nothing left to commit", text: "Continue or stop in the column on the left." };
  if (ahead && behind)
    return { step: { icon: ArrowDownUp, text: "Pull and combine…", count: { ahead, behind }, hint: `You and ${t.target} both have new commits`, run: () => act.integrate(repo) } };
  if (behind) return { step: { icon: ArrowDown, text: "Pull", count: { behind }, hint: "From " + t.target, run: () => act.sync([repo], "pull") } };
  if (ahead) return { step: { icon: ArrowUp, text: "Push", count: { ahead }, hint: "To " + t.target, run: () => act.sync([repo], "push") } };
  if (t.canSync && !t.published)
    return { step: { icon: CloudUpload, text: "Publish branch", hint: `${status.branch} is not on ${t.remote} yet`, run: () => act.sync([repo], "publish") } };
  if (t.remote && repo.unchecked)
    return {
      title: "Could not look for new commits",
      text: `${repo.unchecked}${status.fetched ? ` Last checked ${showDate(status.fetched)}.` : ""}`,
      step: { icon: RefreshCw, text: "Try again", hint: "Fetch " + t.remote, run: () => act.sync([repo], "fetch") },
    };
  return { step: { icon: Check, text: t.published ? "Up to date" : "Nothing to commit" } };
}

/** The arrows are only needed to tell two numbers apart. */
function Count({ behind = 0, ahead = 0 }: { behind?: number; ahead?: number }) {
  if (!behind || !ahead) return plural(behind || ahead, "commit");
  return (
    <>
      <ArrowDown role="img" aria-label="To pull" />
      {behind.toLocaleString()}
      <ArrowUp role="img" aria-label="To push" />
      {ahead.toLocaleString()}
    </>
  );
}

/** With nothing to commit, the next step is usually to sync, or to go and work on the files. */
export default function Clean({ repo, act, update, sample }: { repo: Repo; act: Act; update: Update; sample?: boolean }) {
  const editor = useEditorName("Editor");
  const { title, text, step } = describe(repo, act);
  // The app also fetches on its own, and that must not take the words off the key.
  const running = repo.syncing && (repo.syncing !== "fetch" || repo.unchecked) ? repo.syncing : null;
  const Icon = running ? LoaderCircle : step?.icon;
  const status = repo.status!;
  const web = webAddress(repo);
  const host = web && (hosts[new URL(web).hostname] ?? "Website");
  const tile = (Symbol: LucideIcon, name: string, label: string, key: string, run: () => unknown) => (
    <button key={label} className="keycap" aria-label={label} title={`${label} (${showKey(key)})`} onClick={run}>
      <Symbol />
      <kbd aria-hidden="true">{showKey(key)}</kbd>
      <b>{name}</b>
    </button>
  );
  const tiles = [
    ...(sample
      ? []
      : [
          tile(Code, editor, "Open in " + editor, keys.editor, () => act.openEditor(repo)),
          tile(Folder, folders, "Show in " + folders, keys.folder, () => act.reveal(repo)),
          tile(SquareTerminal, "Terminal", "Open in Terminal", keys.terminal, () => act.openTerminal(repo)),
          host && tile(Globe, host, host === "Website" ? "View on the web" : "View on " + host, keys.web, () => act.browse(repo, tracking(repo).published ? { branch: status.branch } : {})),
        ]),
    status.stashes > 0 &&
      tile(Archive, status.stashes === 1 ? "1 stash" : `${status.stashes.toLocaleString()} stashes`, "Show stashes", keys.stashes, () => update(repo.id, { tab: "stash", stash: null })),
  ].filter(Boolean);
  return (
    <div className="empty clean" style={{ "--tiles": Math.max(tiles.length, 3) }}>
      <div className="now" role="status">
        {title && <h2>{title}</h2>}
        {text && <p>{text}</p>}
        {step && Icon && (
          // One button for every state, so it can sink when the work is done. With another repository it starts anew.
          <button
            key={repo.id}
            className={"keycap step" + (running ? " running" : step.run ? "" : " done")}
            title={step.hint}
            disabled={!step.run || isBusy(repo) || !!repo.syncing}
            onClick={step.run}
          >
            <Icon className={running ? "spin" : undefined} />
            <small>{running ? repo.progress : step.count && <Count {...step.count} />}</small>
            <b>{running ? working[running] : step.text}</b>
          </button>
        )}
      </div>
      {tiles.length > 0 && <div className="tiles">{tiles}</div>}
    </div>
  );
}
