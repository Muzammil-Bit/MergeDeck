import type { ReactNode } from "react";
import Empty, { type ArtName } from "../ui/Empty";
import { isBusy, plural, tracking } from "../data/repo";
import { useEditorName } from "../data/settings";
import type { Selection } from "../sidebar/Side";
import type { Act, Repo, Update } from "../types";

// With nothing to commit, the next step is usually to sync.
function Clean({ repo, act, sample }: { repo: Repo; act: Act; sample?: boolean }) {
  // A repository is only clean once it was read.
  const status = repo.status!;
  const t = tracking(repo);
  const off = isBusy(repo) || !!repo.syncing;
  const name = useEditorName();
  const editor = !sample && (
    <button className="plain" onClick={() => act.openEditor(repo)}>
      Open in {name}
    </button>
  );
  const main = (text: string, run: () => void) => (
    <button className="primary" disabled={off} onClick={run}>
      <span>{text}</span>
    </button>
  );
  if (status.unborn)
    return (
      <Empty art="first" title="Ready for the first commit" actions={editor}>
        Add some files to {repo.name} and they show up here.
      </Empty>
    );
  if (status.operation)
    return (
      <Empty art="clean" title="Nothing left to commit" actions={editor}>
        Continue or abort in the column on the left.
      </Empty>
    );
  const show = (art: ArtName, text: string, button?: ReactNode) => (
    <Empty
      art={art}
      title="Nothing to commit"
      actions={
        (button || editor) && (
          <>
            {editor}
            {button}
          </>
        )
      }
    >
      {text}
    </Empty>
  );
  if (t.canSync && t.behind)
    return show(
      "pull",
      t.ahead
        ? `Both your ${status.branch} and ${t.target} have new commits.`
        : `${t.target} has ${plural(t.behind, "commit")} you don’t have yet.`,
      main("Pull " + plural(t.behind, "commit"), () => (t.ahead ? act.integrate(repo) : act.sync([repo], "pull"))),
    );
  if (t.canSync && t.ahead)
    return show(
      "push",
      `${plural(t.ahead, "commit")} ${t.ahead === 1 ? "is" : "are"} ready to push to ${t.target}.`,
      main("Push " + plural(t.ahead, "commit"), () => act.sync([repo], "push")),
    );
  if (t.canSync && !t.published)
    return show(
      "push",
      `${status.branch} is not on ${t.remote} yet.`,
      main("Publish branch", () => act.sync([repo], "publish")),
    );
  return show("clean", `Everything in ${repo.name} is committed${t.published ? " and pushed" : ""}.`);
}

/** Fills the pane of a repository when there is no file, commit or stash to show. */
export default function Vacant({
  repo,
  why,
  text,
  act,
  update,
  relocate,
  sample,
}: {
  repo: Repo;
  why: Selection["why"];
  text: Selection["empty"];
  act: Act;
  update: Update;
  relocate?: (repo: Repo) => void;
  sample?: boolean;
}) {
  const button = (label: string, run: () => void) => (
    <button className="plain" onClick={run}>
      {label}
    </button>
  );
  const changes = () => update(repo.id, { tab: "changes" });
  const { compare } = repo;
  switch (why) {
    case "clean":
      return <Clean {...{ repo, act, sample }} />;
    case "filter":
      return (
        <Empty art="find" title="No files match" actions={button("Clear filter", () => update(repo.id, { filter: "" }))}>
          No changed file has “{repo.filter.trim()}” in its name.
        </Empty>
      );
    case "search":
      return (
        <Empty art="find" title="No commits found" actions={button("Clear search", () => update(repo.id, { search: "" }))}>
          Nothing in the history matches “{repo.search.trim()}”.
        </Empty>
      );
    case "track":
      return (
        <Empty art="find" title="No commits found" actions={button("Show all commits", () => act.trackFile(repo, null))}>
          No commit on this branch changed {repo.track}.
        </Empty>
      );
    case "even":
      return (
        <Empty art="even" title={text} actions={button("Stop comparing", () => act.compare(repo, null))}>
          {compare?.side === "behind"
            ? `${repo.status?.branch ?? "Your branch"} already has all of its commits.`
            : `${repo.status?.branch ?? "Your branch"} has no commits of its own.`}
        </Empty>
      );
    case "unborn":
      return (
        <Empty art="first" title="No commits yet" actions={button("Go to changes", changes)}>
          The history of {repo.name} starts with your first commit.
        </Empty>
      );
    case "stash":
      return (
        <Empty art="stash" title="No stashes" actions={button("Back to changes", changes)}>
          Stash changes to put them aside and come back to them later.
        </Empty>
      );
    default:
      return (
        <Empty
          art="lost"
          title={why === "log" ? "Can’t read the history" : `Can’t read ${repo.name}`}
          actions={repo.error && relocate && button("Locate the folder…", () => relocate(repo))}
        >
          {text}
        </Empty>
      );
  }
}
