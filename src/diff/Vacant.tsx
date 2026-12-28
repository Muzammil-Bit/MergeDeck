import Empty from "../ui/Empty";
import Clean from "./Clean";
import type { Selection } from "../data/selection";
import type { Act, Client, Repo, Update } from "../types";

/** Fills the pane of a repository when there is no file, commit or stash to show. */
export default function Vacant({
  client,
  repo,
  why,
  text,
  act,
  update,
  relocate,
  sample,
  all,
  clear,
}: {
  client: Client;
  repo: Repo;
  why: Selection["why"];
  text: Selection["empty"];
  act: Act;
  update: Update;
  relocate?: (repo: Repo) => void;
  sample?: boolean;
  /** All repositories are listed, so the others may still have a match. */
  all: boolean;
  /** Clears the filter or the search of what is on screen. */
  clear: (what: "filter" | "search") => void;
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
      return <Clean {...{ client, repo, act, update, sample }} />;
    case "filter":
      return (
        <Empty art="find" title={all ? `No files match in ${repo.name}` : "No files match"} actions={button("Clear filter", () => clear("filter"))}>
          No changed file has “{repo.filter.trim()}” in its name.
        </Empty>
      );
    case "search":
      return (
        <Empty art="find" title={all ? `No commits found in ${repo.name}` : "No commits found"} actions={button("Clear search", () => clear("search"))}>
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
