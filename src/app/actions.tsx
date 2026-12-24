import { isConflict, isNested, isUndecided, nameOf, plural, problem, syncPlan, tracking, webAddress } from "../data/repo";
import { getSettings, setAutomaticEditor } from "../data/settings";
import type { Place, SyncPlan, CommitPlan } from "../data/repo";
import type { Range } from "../diff/model";
import type { Api, Blocked, Change, Decision, Report, Side, Switch, SyncAction, Tools, Touched, View } from "../data/api";
import type {
  Ask,
  Branch,
  Client,
  Commit,
  Compared,
  Draft,
  FormConfig,
  MergeKind,
  Next,
  Notify,
  OpenView,
  Perform,
  Repo,
  SharedDraft,
  Stash,
  Update,
  Write,
} from "../types";

/** What identifies a branch. The menu bar knows no more than this about the current one. */
type BranchName = Pick<Branch, "name" | "remote" | "upstream">;

interface Context {
  client: Client;
  ask: Ask;
  notify: Notify;
  update: Update;
  refresh: (id: number) => Promise<unknown>;
  perform: Perform;
  write: Write;
  lockAll: (ids: number[], switching: string, work: (report: Report) => Promise<Blocked[]>) => Promise<Blocked[]>;
  /** Callers only ask for repositories that are still in the list. */
  repoOf: (id: number) => Repo;
  openView: OpenView;
  openSettings: (tab?: string) => void;
  clearProblem: () => void;
  /** Leaves the view of all repositories, for what only makes sense in one. */
  single: (id: number) => void;
}

interface CommitChoices {
  hidden?: boolean;
  skipHooks?: boolean;
  signOff?: boolean;
  allowLarge?: boolean;
}
type SwitchChoices = Omit<Switch, "branch">;
interface SyncChoices {
  silent?: boolean;
  how?: (repo: Repo) => SyncAction;
  left?: string[];
}

export type Act = ReturnType<typeof createActions> & {
  perform: Perform;
  openView: OpenView;
  /** Worktrees that are open here follow when their folder moves or goes. */
  movedFolder: (from: string, to: string) => Promise<unknown>;
  removedFolder: (path: string) => Promise<void>;
};

export const local = (name: string) => "refs/heads/" + name;
export const refOf = (branch: BranchName) =>
  branch.remote ? `refs/remotes/${branch.remote}/${branch.name}` : local(branch.name);
export const labelOf = (branch: BranchName) => (branch.remote ? branch.remote + "/" : "") + branch.name;

const trailer = /^co-authored-by:\s*(.+?)\s*$/i;
const signed = /^signed-off-by:/i;

// Summary, description and co-authors of a commit message. Signatures stay in the description.
export function splitMessage(message: string): Draft {
  const [summary, ...rest] = message.split("\n");
  const lines = rest.join("\n").trim().split("\n");
  const people: string[] = [];
  const signatures: string[] = [];
  while (lines.length) {
    const line = lines.at(-1)!;
    const [, person] = trailer.exec(line) ?? [];
    if (person) people.unshift(person);
    else if (signed.test(line)) signatures.unshift(line);
    else if (line.trim() || !(people.length || signatures.length)) break;
    lines.pop();
  }
  if (signatures.length) lines.push("", ...signatures);
  return { summary, body: lines.join("\n").trim(), coauthors: people.length ? people.join(", ") : null };
}

export function joinMessage({ summary, body, coauthors }: Draft) {
  const people = (coauthors ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => "Co-authored-by: " + name);
  return [summary.trim(), body.trim(), people.join("\n")].filter(Boolean).join("\n\n");
}

export const signsOff = (repo: Pick<Repo, "signOff">) => repo.signOff ?? getSettings().signOff;

const listOf = (names: string[]) => (
  <ul className="names-list">
    {names.slice(0, 6).map((name) => (
      <li key={name}>{name}</li>
    ))}
    {names.length > 6 && <li>and {names.length - 6} more</li>}
  </ul>
);

export const targetOf = ({ name, from, code, staged, unstaged }: Change | (Touched & { staged?: undefined; unstaged?: undefined })) => ({ name, from, code, staged, unstaged });

// Everything a person can do to a repository, in one place. Buttons, menus and shortcuts share it.
// `ctx` gives access to the current state and to the dialog, notice and lock of the app.
export function createActions(ctx: Context) {
  const { client, ask, notify, update, refresh, perform, write, repoOf } = ctx;
  const { git } = client;

  // Which of these commits did somebody else possibly fetch already?
  const shared = (repo: Repo, hashes: string[]) =>
    repo.status!.remotes.length > 0 && hashes.some((hash) => !repo.log?.local.has(hash));
  const sharedNote = (repo: Repo) =>
    `Some of these commits are already on ${tracking(repo).remote}. Changing them means you have to force push, and others who have them will need to update.`;

  let tools: Promise<Tools> | undefined;
  const findTools = () =>
    (tools ??= git("tools").then(
      (found) => {
        setAutomaticEditor(found.editors[0] ?? "");
        return found;
      },
      () => ({ editors: [], terminals: [] }),
    ));

  async function openIn(repo: Repo, file: string | null, terminal: boolean) {
    const chosen = getSettings()[terminal ? "terminal" : "editor"];
    try {
      const app = chosen || (await findTools())[terminal ? "terminals" : "editors"][0];
      if (!app) {
        notify(`Choose ${terminal ? "a terminal" : "an editor"} in the settings first.`, true);
        return ctx.openSettings("tools");
      }
      await git("open", { id: repo.id, app, file, terminal });
    } catch (e) {
      notify(problem(e).text, true);
    }
  }

  // Commits the staged files of one repository.
  function record({ id, status, assumed, amend, skipHooks, ...repo }: Repo, message: string, options: CommitChoices = {}) {
    const staged = status!.files.filter((f) => f.staged);
    // What was left out of this commit stays out of the next one.
    update(id, { left: status!.files.filter((f) => f.unstaged).map((f) => f.name) });
    return perform(id, (progress) =>
      git(
        "commit",
        {
          id,
          message,
          expected: staged.map((f) => f.name),
          options: {
            amend: !!amend,
            empty: !staged.length,
            signOff: options.signOff ?? signsOff(repo),
            skipHooks: skipHooks || !!options.skipHooks,
            allowLarge: !!options.allowLarge,
            stage: assumed && staged.length > 0,
          },
        },
        progress,
      ),
    );
  }
  // Ticks files. While Git has nothing staged, only the names of the unticked ones are kept.
  function tick(repo: Repo, files: Change[], on: boolean, work: () => Promise<unknown>, next?: Partial<Repo>) {
    const { id, assumed, status } = repo;
    const names = new Set(files.map((f) => f.name));
    return write(
      id,
      async () => {
        if (!assumed || (on && files.some(isNested))) await work();
        // Without the last staged file everything would count as ticked again.
        update(id, { left: status!.files.filter((f) => (names.has(f.name) ? !on : !f.staged)).map((f) => f.name) });
      },
      next,
    );
  }
  const noDraft = { summary: "", body: "", coauthors: null, amend: null, skipHooks: false, hash: null, hashes: [] };

  /** Goes to the first file that needs a decision, and answers whether there is one. */
  function nextConflict(id: number) {
    const file = repoOf(id).status?.files.find(isUndecided)?.name;
    if (file) update(id, { tab: "changes", filter: "", file, files: [file] });
    return !!file;
  }
  /** The same for an operation that just stopped. Its next steps need the repository by itself. */
  function showConflicts(id: number) {
    const found = nextConflict(id);
    if (found) ctx.single(id);
    return found;
  }

  const resolved = (repo: Repo, files: string[]) =>
    notify(`Resolved ${files.length === 1 ? nameOf(files[0]) : plural(files.length, "file")}`, false, {
      label: "Undo",
      run: () =>
        write(
          repo.id,
          async () => {
            for (const file of files) await git("reopen", { id: repo.id, file });
          },
          { file: files[0] },
        ),
    });

  // Says what happened and how to take it back. The menu keeps the way back after the message is gone.
  function offer(id: number, text: string, back: (() => Promise<unknown>) | null | false) {
    const run = async () => {
      // Nobody can call this without a way back.
      if (back && (await write(id, back))) update(id, { undo: null });
    };
    update(id, { undo: back ? run : null });
    notify(text, false, back && { label: "Undo", run });
  }
  // Things that can be taken back start without a question.
  const start = (config: { run(values: {}): Promise<Next> }) =>
    config.run({}).then(
      (next) => next && ask(next),
      (e) => problem(e).code !== "cancelled" && notify(problem(e).text, true),
    );

  const quietly = (work: Promise<unknown>) => work.catch((e) => notify(problem(e).text, true));

  const act = {
    findTools,
    showConflicts,
    openEditor: (repo: Repo, file: string | null = null) => openIn(repo, file, false),
    openTerminal: (repo: Repo) => openIn(repo, null, true),
    reveal: (repo: Repo, file: string | null = null) => quietly(git("reveal", { id: repo.id, file })),
    launch: (repo: Repo, file: string) => quietly(git("launch", { id: repo.id, file })),
    showLog: () => quietly(git("showLog")),
    copy(text: string, what: string) {
      quietly(navigator.clipboard.writeText(text).then(() => notify(`Copied ${what}`)));
    },
    browse(repo: Repo, at: Place) {
      const url = webAddress(repo, at);
      if (url) quietly(git("browse", { url }));
      else notify("The remote of this repository has no website Merge Deck knows.");
    },

    // Files
    write,
    stage(repo: Repo, files: Change[], staged: boolean, next?: Partial<Repo>) {
      // The old name of a staged rename is gone from the index. Only unstaging brings it back.
      const names = files.flatMap((f) => (f.from && !staged ? [f.name, f.from] : f.name));
      const ticked = repo.assumed ? repo.status!.files.filter((f) => f.staged).map((f) => f.name) : [];
      return tick(repo, files, staged, () => git("stage", { id: repo.id, files: [...ticked, ...names], staged }), next);
    },
    stageAll: (repo: Repo, staged: boolean) => tick(repo, repo.status!.files, staged, () => git("stageAll", { id: repo.id, staged })),
    stageLines(repo: Repo, file: Change, lines: Range[], every: boolean, tag: string, view: View) {
      const next = { file: file.name };
      const work = () => git("stageLines", { id: repo.id, file: file.name, tag, view, lines });
      if (every || !lines.length) return tick(repo, [file], every, work, next);
      return write(
        repo.id,
        async () => {
          await work();
          // Git has something staged now, so the other ticked files have to be staged as well.
          const others = repo.assumed ? repo.status!.files.filter((f) => f.staged && f.name !== file.name).map((f) => f.name) : [];
          if (others.length) await git("stage", { id: repo.id, files: others, staged: true });
        },
        next,
      );
    },
    discard(repo: Repo, files: Change[]) {
      const names = files.map((f) => f.name);
      const run = (permanent: boolean) => async (): Promise<Next> => {
        try {
          const undo = await perform(repo.id, () => git("discard", { id: repo.id, files: names, permanent }));
          const what = "Discarded changes to " + (names.length === 1 ? nameOf(names[0]) : plural(names.length, "file"));
          offer(
            repo.id,
            undo || permanent ? what : what + ". The old version is in the Trash.",
            undo && (() => git("undoDiscard", { id: repo.id, undo })),
          );
        } catch (e) {
          if (permanent || problem(e).code !== "trash") throw e;
          return {
            title: "Delete them for good?",
            text: "The files could not be moved to the Trash. Deleting them for good cannot be undone.",
            confirm: "Delete for good",
            danger: true,
            run: run(true),
          };
        }
      };
      // Submodules and conflicts cannot be brought back exactly.
      const lost = files.some((f) => f.sub || isConflict(f) || f.name.endsWith("/"));
      (lost ? ask : start)({
        title: names.length === 1 ? `Discard changes to ${nameOf(names[0])}?` : `Discard changes to ${plural(names.length, "file")}?`,
        text: (
          <>
            {names.length > 1 && listOf(names)}
            <p>Your current version goes to the Trash.</p>
          </>
        ),
        confirm: "Discard changes",
        danger: true,
        run: run(false),
      });
    },
    discardLines(repo: Repo, file: Change, what: string, lines: Range[], tag: string, view: View) {
      return start({
        async run() {
          const undo = await perform(repo.id, () => git("discardLines", { id: repo.id, file: file.name, tag, view, lines }));
          offer(repo.id, `Discarded a ${what} of ${nameOf(file.name)}`, undo && (() => git("undoDiscard", { id: repo.id, undo })));
        },
      });
    },
    ignore(repo: Repo, file: string, kind: Parameters<Api["ignore"]>[0]["kind"]) {
      return write(repo.id, () => git("ignore", { id: repo.id, file, kind }));
    },
    stash(repo: Repo, files: string[] = []) {
      ask<{ message: string }>({
        title: files.length ? `Stash ${plural(files.length, "file")}` : "Stash all changes",
        text: "Your changes are put aside and the files go back to the last commit. You can restore them at any time.",
        fields: [{ name: "message", label: "Name", value: "Changes on " + repo.status!.branch, select: true }],
        confirm: "Stash changes",
        validate: ({ message }) => !message.trim(),
        run: ({ message }) => perform(repo.id, () => git("stash", { id: repo.id, files, message: message.trim() })),
      });
    },
    async restoreStash(repo: Repo, stash: Stash) {
      if (await write(repo.id, () => git("restoreStash", { id: repo.id, hash: stash.hash })))
        update(repo.id, { tab: "changes", stash: null });
    },
    dropStash(repo: Repo, stash: Stash) {
      const { hash, title } = stash;
      return start({
        async run() {
          await perform(repo.id, () => git("dropStash", { id: repo.id, hash }));
          offer(repo.id, "Discarded the stash", () => git("storeStash", { id: repo.id, hash, title }));
        },
      });
    },

    // Commits
    async commit(repo: Repo, hidden = 0, options: CommitChoices = {}): Promise<boolean | void> {
      const { id } = repo;
      if (hidden && !options.hidden)
        return ask({
          title: `Commit ${plural(hidden, "file")} you cannot see?`,
          text: "The filter hides some of the selected files. They are part of this commit.",
          confirm: "Commit all of them",
          remember: "hidden",
          run: async () => void act.commit(repoOf(id), hidden, { ...options, hidden: true }),
        });
      update(id, { failure: null });
      try {
        await record(repo, joinMessage(repo), options);
        update(id, noDraft);
        return true;
      } catch (e) {
        const { code, text } = problem(e);
        if (code === "cancelled") return false;
        if (code === "heavy")
          ask({
            title: "Commit very large files?",
            text: (
              <>
                {listOf(text.split("\n"))}
                <p>GitHub refuses files over 100 MB. Git LFS can store them instead. You find it in the repository settings.</p>
              </>
            ),
            confirm: "Commit anyway",
            danger: true,
            run: async () => void act.commit(repoOf(id), hidden, { ...options, allowLarge: true }),
          });
        else update(id, { failure: { text, hook: code === "hook" } });
        return false;
      }
    },
    // One message for the staged files of several repositories. Each commit stands on its own,
    // so one that fails keeps the message for another try and does not stop the others.
    async commitAll(draft: SharedDraft, { targets, hidden }: Pick<CommitPlan, "targets" | "hidden">, done: () => void): Promise<void> {
      if (hidden)
        return ask({
          title: `Commit ${plural(hidden, "file")} you cannot see?`,
          text: "A filter hides some of the selected files. They are part of these commits.",
          confirm: "Commit all of them",
          remember: "hidden",
          run: async () => void act.commitAll(draft, { targets, hidden: 0 }, done),
        });
      const { summary, body, coauthors, skipHooks } = draft;
      const message = joinMessage(draft);
      const failed: string[] = [];
      await Promise.all(
        targets.map(async ({ id }) => {
          update(id, { failure: null });
          try {
            await record({ ...repoOf(id), skipHooks: false }, message, { skipHooks, signOff: signsOff(draft) });
            const { summary: own, body: ownBody } = repoOf(id);
            // An earlier try may have left the message here.
            update(id, { hash: null, hashes: [], ...(own === summary && ownBody === body && { summary: "", body: "", coauthors: null }) });
          } catch (e) {
            const { code, text } = problem(e);
            const why = code === "heavy" ? "These files are very large: " + text.split("\n").join(", ") : text;
            const { name, summary: own, body: ownBody } = repoOf(id);
            failed.push(`${name}: ${why}`);
            update(id, {
              failure: { text: why, hook: code === "hook" },
              ...(!own && !ownBody && { summary, body, coauthors }),
            });
          }
        }),
      );
      const count = targets.length - failed.length;
      const where = count === 1 ? "1 repository" : `${count} repositories`;
      if (failed.length) return notify(`${count ? `Committed in ${where}, but not in all of them.` : "Nothing was committed."}\n${failed.join("\n")}`, true);
      done();
      const ids = targets.map((r) => r.id);
      const pushable = syncPlan(ids.map(repoOf)).push.length > 0;
      notify(`Committed in ${where}`, false, pushable && { label: "Push all", run: () => act.syncAll(ids.map(repoOf), "push") });
    },
    emptyCommit(repo: Repo) {
      const { id, skipHooks } = repo;
      ask<{ summary: string }>({
        title: "Create an empty commit",
        text: "It has a message but no changes, for example to start a build again.",
        fields: [{ name: "summary", label: "Summary" }],
        confirm: "Create commit",
        validate: ({ summary }) => !summary.trim(),
        run: ({ summary }) =>
          perform(id, () =>
            git("commit", {
              id,
              message: summary.trim(),
              expected: [],
              options: { amend: false, empty: true, signOff: signsOff(repo), skipHooks, allowLarge: false, stage: false },
            }),
          ),
      });
    },
    async amend(repo: Repo) {
      if (repo.amend) return update(repo.id, { amend: null, ...repo.amend.draft });
      const { id, summary, body, coauthors } = repo;
      const status = repo.status!;
      const start = async () => {
        const { message } = await git("details", { id, from: null, to: status.head });
        ctx.single(id);
        update(id, { tab: "changes", amend: { draft: { summary, body, coauthors } }, ...splitMessage(message) });
      };
      if (status.last || !status.remotes.length) return quietly(start());
      ask({
        title: "Amend a commit that is already pushed?",
        text: sharedNote(repo),
        confirm: "Amend",
        remember: "amendPushed",
        run: start,
      });
    },
    undoCommit(repo: Repo) {
      const { last } = repo.status!;
      if (!last) return;
      const run = async () => {
        const { message } = await git("details", { id: repo.id, from: null, to: last.hash });
        await perform(repo.id, () => git("undoCommit", { id: repo.id, hash: last.hash }));
        const { summary, body, status } = repoOf(repo.id);
        const draft = !summary && !body && splitMessage(message);
        ctx.single(repo.id);
        update(repo.id, { tab: "changes", amend: null, ...draft });
        // Before the first commit there is nothing to move back from.
        const back = status && !status.unborn;
        offer(
          repo.id,
          `Took back “${last.title}”. Its changes are still selected.`,
          back &&
            (async () => {
              await git("moveBack", { id: repo.id, from: status.head, to: last.hash, soft: true });
              const now = repoOf(repo.id);
              if (draft && now.summary === draft.summary && now.body === draft.body)
                update(repo.id, { summary: "", body: "", coauthors: null });
            }),
        );
      };
      return start({ run });
    },
    revert(repo: Repo, commit: Commit) {
      return write(repo.id, () => git("revert", { id: repo.id, hash: commit.hash }), { hash: null, hashes: [] });
    },
    reset(repo: Repo, commit: Commit) {
      const { head, branch } = repo.status!;
      const { commits } = repo.log!;
      const pushed = shared(repo, commits.slice(0, commits.indexOf(commit)).map((c) => c.hash));
      (pushed ? ask : start)({
        title: `Reset ${branch} to this commit?`,
        text: (
          <>
            <p>Every commit after “{commit.title}” is removed from the branch. The changes stay in your files.</p>
            <p>{sharedNote(repo)}</p>
          </>
        ),
        confirm: "Reset branch",
        danger: true,
        remember: "reset",
        run: async () => {
          await perform(repo.id, () => git("reset", { id: repo.id, hash: commit.hash }));
          offer(repo.id, `Reset ${branch} to “${commit.title}”`, () =>
            git("moveBack", { id: repo.id, from: commit.hash, to: head, soft: false }),
          );
        },
      });
    },
    checkout(repo: Repo, commit: Commit) {
      ask({
        title: "Check out this commit?",
        text: "You will leave your branch. New commits then belong to no branch until you create one.",
        confirm: "Check out commit",
        remember: "checkout",
        run: () => perform(repo.id, () => git("checkout", { id: repo.id, hash: commit.hash })),
      });
    },
    async cherryPick(repo: Repo, commits: Commit[], branch?: Branch) {
      if (commits.length > 1 && commits.some((c) => c.parents > 1))
        return notify("Merge commits can only be copied one at a time.", true);
      // Oldest first, so they end up in the same order.
      const hashes = commits.map((c) => c.hash).reverse();
      const to = branch && { branch: branch.name, base: branch.remote };
      if (await write(repo.id, () => git("cherryPick", { id: repo.id, hashes, branch: to }), { hash: null, hashes: [] }))
        if (!showConflicts(repo.id) && !repoOf(repo.id).status?.operation)
          notify(`Copied ${plural(commits.length, "commit")} to ${branch?.name ?? repo.status!.branch}`);
    },
    reorder(repo: Repo, commits: Commit[], after?: Commit) {
      const run = () =>
        perform(repo.id, () =>
          git("rewrite", { id: repo.id, moved: commits.map((c) => c.hash), after: after?.hash ?? null, message: null }),
        );
      const list = repo.log!.commits;
      // Everything above the lowest place that changes gets a new hash.
      const lowest = after ? list.indexOf(after) - 1 : list.length - 1;
      const affected = list.slice(0, Math.max(lowest, ...commits.map((c) => list.indexOf(c))) + 1);
      if (!shared(repo, affected.map((c) => c.hash))) return write(repo.id, () => git("rewrite", { id: repo.id, moved: commits.map((c) => c.hash), after: after?.hash ?? null, message: null }));
      ask({ title: "Reorder pushed commits?", text: sharedNote(repo), confirm: "Reorder", danger: true, remember: "rewrite", run });
    },
    async squash(repo: Repo, commits: Commit[], into: Commit) {
      const all = [into, ...commits.filter((c) => c !== into).reverse()];
      const messages = await Promise.all(
        all.map((c) => git("details", { id: repo.id, from: null, to: c.hash }).then((d) => splitMessage(d.message))),
      ).catch((e) => notify(problem(e).text, true));
      if (!messages) return;
      const rest = messages.slice(1).flatMap((m) => [m.summary, m.body]);
      const people = [...new Set(messages.flatMap((m) => m.coauthors?.split(", ") ?? []))].join(", ");
      const list = repo.log!.commits;
      const affected = list.slice(0, Math.max(...all.map((c) => list.indexOf(c))) + 1);
      ask<{ summary: string; body: string }>({
        title: `Squash ${all.length} commits into one`,
        text: shared(repo, affected.map((c) => c.hash)) ? sharedNote(repo) : null,
        fields: [
          { name: "summary", label: "Summary", value: messages[0].summary },
          { name: "body", label: "Description", type: "long", rows: 6, value: [messages[0].body, ...rest].filter(Boolean).join("\n\n") },
        ],
        confirm: "Squash commits",
        validate: ({ summary }) => !summary.trim(),
        run: async (values) => {
          const message = joinMessage({ ...values, coauthors: people });
          const moved = all.slice(1).map((c) => c.hash);
          await perform(repo.id, () => git("rewrite", { id: repo.id, moved, after: into.hash, message }));
          update(repo.id, { hash: null, hashes: [] });
        },
      });
    },

    // Tags
    tag(repo: Repo, commit: Commit) {
      const { remote } = tracking(repo);
      ask<{ name: string; message: string; push?: boolean }>({
        title: "Create a tag",
        text: `It marks “${commit.title}”.`,
        fields: [
          { name: "name", label: "Name", placeholder: "v1.0.0" },
          { name: "message", label: "Description", placeholder: "Optional" },
          ...(remote ? [{ name: "push" as const, type: "check" as const, label: `Push the tag to ${remote}`, value: false }] : []),
        ],
        confirm: "Create tag",
        validate: ({ name }) => !name.trim(),
        run: ({ name, message, push }) =>
          perform(repo.id, () =>
            git("tag", { id: repo.id, name: name.trim(), hash: commit.hash, message, remote: push && remote ? remote : null }),
          ),
      });
    },
    deleteTag(repo: Repo, name: string) {
      const { remote } = tracking(repo);
      ask<{ remote?: boolean }>({
        title: `Delete the tag ${name}?`,
        fields: remote ? [{ name: "remote", type: "check", label: `Also delete it on ${remote}`, value: false }] : [],
        confirm: "Delete tag",
        danger: true,
        run: (values) => perform(repo.id, () => git("deleteTag", { id: repo.id, name, remote: values.remote && remote ? remote : null })),
      });
    },
    async pushTag(repo: Repo, name: string | null = null) {
      // Only offered with a remote.
      const remote = tracking(repo).remote!;
      if (await write(repo.id, () => git("pushTag", { id: repo.id, remote, name })))
        notify(name ? `Pushed ${name} to ${remote}` : `Pushed all tags to ${remote}`);
    },

    // Branches
    async switchTo(ids: number[], branch: string, { create = false, base = null, stash }: SwitchChoices = {}): Promise<Blocked[]> {
      const { switching } = getSettings();
      const dirty = ids.filter((id) => repoOf(id).status?.files.length);
      if (stash === undefined && switching === "ask" && dirty.length) {
        ask<{ how: string }>({
          title: `Switch to ${branch}`,
          text: `You have changes in ${dirty.map((id) => repoOf(id).name).join(", ")}.`,
          fields: [
            {
              name: "how",
              type: "choice",
              value: "bring",
              options: [
                { value: "bring", label: "Bring my changes along" },
                { value: "leave", label: "Leave my changes here", hint: "They are stashed and wait for you to come back." },
              ],
            },
          ],
          confirm: "Switch branch",
          run: async ({ how }) => {
            const blocked = await act.switchTo(ids, branch, { create, base, stash: how === "leave" });
            if (blocked.length) throw blocked.map((b) => `${(b.id === null ? undefined : repoOf(b.id))?.name ?? "Merge Deck"}: ${b.reason}`).join("\n");
          },
        });
        return [];
      }
      return ctx.lockAll(ids, branch, (report) =>
        git("switch", { ids, to: { branch, create, base, stash: stash ?? switching === "stash" } }, report),
      );
    },
    // The same for menus, which are gone by the time it is done.
    async switchFromMenu(ids: number[], branch: string, options?: SwitchChoices): Promise<void> {
      const blocked = await act.switchTo(ids, branch, options);
      if (!blocked.length) return ctx.clearProblem();
      const reasons = blocked.map(({ id, reason }) => (ids.length > 1 && id !== null && repoOf(id) ? `${repoOf(id).name}: ${reason}` : reason));
      const title = ids.length > 1 ? "No branches were switched." : `Could not switch to ${branch}.`;
      // Only local changes are in the way, and those can be put aside.
      const retry = blocked.every((b) => b.dirty) && {
        label: "Stash changes and switch",
        run: () => act.switchFromMenu(ids, branch, { ...options, stash: true }),
      };
      notify([title, ...reasons].join("\n"), true, retry || undefined);
    },
    newBranch(repo: Repo, commit?: Commit) {
      const { branch: current, unborn } = repo.status!;
      git("branches", { id: repo.id }).then(({ main, list }) => {
        const start = list.find((b) => b.name === main && b.remote === "origin") ?? list.find((b) => b.name === main);
        const choices = !commit && main !== current && !unborn && start;
        ask<{ name: string; base?: string }>({
          title: "Create a branch",
          text: commit && `It starts at “${commit.title}”.`,
          fields: [
            { name: "name", label: "Name", placeholder: "feature/new-idea" },
            ...(choices
              ? [
                  {
                    name: "base" as const,
                    type: "choice" as const,
                    label: "Start from",
                    value: "",
                    options: [
                      { value: "", label: current, hint: "The current branch" },
                      { value: refOf(choices), label: labelOf(choices), hint: "The default branch" },
                    ],
                  },
                ]
              : []),
          ],
          confirm: "Create branch",
          validate: ({ name }) => !name.trim(),
          run: async ({ name, base }) => {
            const branch = name.trim().replace(/\s+/g, "-");
            const blocked = await act.switchTo([repo.id], branch, { create: true, base: commit?.hash ?? (base || null) });
            if (blocked.length) throw blocked[0].reason;
          },
        });
      }, (e) => notify(problem(e).text, true));
    },
    renameBranch(repo: Repo, branch: BranchName) {
      const pushed = branch.upstream;
      ask<{ name: string }>({
        title: `Rename ${branch.name}`,
        text: pushed && `The branch on the remote keeps its old name. Publish the renamed branch to add it there.`,
        fields: [{ name: "name", label: "New name", value: branch.name, select: true }],
        confirm: "Rename branch",
        validate: ({ name }) => !name.trim() || name.trim() === branch.name,
        run: ({ name }) =>
          perform(repo.id, () => git("renameBranch", { id: repo.id, from: branch.name, to: name.trim().replace(/\s+/g, "-") })),
      });
    },
    async deleteBranch(repo: Repo, branch: BranchName) {
      const { main, list } = await git("branches", { id: repo.id });
      const copy = branch.remote
        ? branch
        : list.find((b) => b.remote && labelOf(b) === branch.upstream) ?? list.find((b) => b.remote && b.name === branch.name);
      const current = !branch.remote && branch.name === repo.status!.branch;
      if (current && (!main || main === branch.name)) return notify("The default branch cannot be deleted while it is checked out.", true);
      ask<{ remote?: boolean }>({
        title: `Delete ${labelOf(branch)}?`,
        text: branch.remote
          ? `It is deleted on ${branch.remote} for everyone.`
          : `Commits that are on no other branch are lost with it.${current ? ` You will be switched to ${main}.` : ""}`,
        fields:
          !branch.remote && copy
            ? [{ name: "remote", type: "check", label: `Also delete it on ${copy.remote}`, value: false }]
            : [],
        confirm: "Delete branch",
        danger: true,
        run: async (values) => {
          if (current) {
            const blocked = await act.switchTo([repo.id], main!);
            if (blocked.length) throw blocked[0].reason;
          }
          const hash = await perform(repo.id, () =>
            git("deleteBranch", {
              id: repo.id,
              branch: branch.name,
              local: !branch.remote,
              remote: branch.remote ?? (values.remote ? copy!.remote! : null),
            }),
          );
          if (hash)
            notify(`Deleted ${branch.name}`, false, {
              label: "Undo",
              run: () => act.switchTo([repo.id], branch.name, { create: true, base: hash }),
            });
        },
      });
    },
    merge: (repo: Repo, branch: Branch, how: MergeKind = "merge"): void => ctx.openView("merge", { repo, branch, how }),
    async mergeNamed(repo: Repo, { ref }: Compared) {
      const { list } = await git("branches", { id: repo.id });
      const branch = list.find((b) => refOf(b) === ref);
      if (branch) act.merge(repo, branch);
    },
    async updateFromMain(repo: Repo) {
      try {
        const { main, list } = await git("branches", { id: repo.id });
        const { remote } = tracking(repo);
        const branch = list.find((b) => b.name === main && b.remote === remote) ?? list.find((b) => b.name === main);
        if (!branch) return notify("This repository has no default branch yet.");
        act.merge(repo, branch);
      } catch (e) {
        notify(problem(e).text, true);
      }
    },
    compare(repo: Repo, branch: Branch | null) {
      ctx.single(repo.id);
      update(repo.id, {
        tab: "history",
        compare: branch && { ref: refOf(branch), name: labelOf(branch), side: "behind" },
        track: null,
        log: null,
        hash: null,
        hashes: [],
      });
    },
    // Every commit that changed this file, or the whole history again without one.
    trackFile(repo: Repo, file: string | null) {
      ctx.single(repo.id);
      update(repo.id, { tab: "history", track: file, search: "", compare: null, log: null, hash: null, hashes: [] });
    },
    async finish(repo: Repo, action: Parameters<Api["finish"]>[0]["action"]) {
      if (action !== "abort") {
        // A rebase can stop again at its next commit.
        if (await write(repo.id, () => git("finish", { id: repo.id, action }))) showConflicts(repo.id);
        return;
      }
      ask({
        title: `Stop this ${repo.status!.operation!.kind}?`,
        text: "Everything goes back to how it was before, including the conflicts you already resolved.",
        confirm: "Stop and go back",
        danger: true,
        run: () => perform(repo.id, () => git("finish", { id: repo.id, action })),
      });
    },
    async resolve(repo: Repo, files: string[], side: Side) {
      if (!(await write(repo.id, () => git("resolve", { id: repo.id, files, side })))) return false;
      // Bringing back a file that was edited by hand would lose those edits.
      if (side !== "done") resolved(repo, files);
      nextConflict(repo.id);
      return true;
    },
    // One choice for every conflict in a file.
    async resolveWith(repo: Repo, file: string, tag: string, choices: Decision[]) {
      if (!(await write(repo.id, () => git("resolveWith", { id: repo.id, file, tag, choices })))) return false;
      resolved(repo, [file]);
      nextConflict(repo.id);
      return true;
    },

    // Remotes
    // Pushes or pulls every repository that can do it without a decision, and names the others.
    async syncAll(repos: Repo[], what: Exclude<keyof SyncPlan, "stuck">): Promise<void> {
      const plan = syncPlan(repos);
      const how = (repo: Repo): SyncAction => (what === "push" && !tracking(repo).published ? "publish" : what);
      const left = plan.stuck.map((r) => `${r.name}: Both sides have new commits. Pull this one by itself first.`);
      if (plan[what].length || left.length) await act.sync(plan[what], what, { how, left });
    },
    // `how` chooses the action for each repository. `left` names those that were not even tried.
    async sync(targets: Repo[], name: SyncAction, { silent = false, how, left = [] }: SyncChoices = {}): Promise<void> {
      const failed = [...left];
      await Promise.all(
        targets.map(async ({ id }) => {
          const repo = repoOf(id);
          const action = how?.(repo) ?? name;
          if (repo.syncing || (repo.busy && action !== "fetch")) return;
          const { remote } = tracking(repo);
          if (!remote) return;
          if (!silent) update(id, { syncing: action, progress: null });
          let checked: number | null = null;
          try {
            await git(
              "sync",
              { id, action, remote, branch: repo.status!.branch, silent },
              silent ? undefined : (text) => update(id, { progress: text }),
            );
            if (action === "fetch" || action === "pull") checked = Date.now();
            update(id, { unchecked: null });
          } catch (e) {
            const found = problem(e);
            if (action === "fetch") update(id, { unchecked: found.code === "auth" ? `${remote} did not accept your sign-in.` : found.text.split("\n")[0] });
            if (silent) return;
            if (found.code === "behind") {
              await git("sync", { id, action: "fetch", remote, branch: repo.status!.branch, silent }).catch(() => {});
              await refresh(id);
              update(id, { syncing: null, progress: null });
              // Several questions at once would hide each other.
              if (how) return void failed.push(`${repo.name}: Somebody pushed to ${remote} before you. Pull this one by itself first.`);
              return act.integrate(repoOf(id), `Somebody pushed to ${remote} before you.`);
            }
            failed.push(
              `${repo.name}: ${found.text}` +
                (found.code === "auth" ? "\nCheck that you have access to this repository, and your name and password or key." : ""),
            );
          }
          await refresh(id);
          if (!silent) update(id, { syncing: null, progress: null, checked });
          // With several repositories, jumping to one of them would hide the others.
          if (["pull", "merge", "rebase"].includes(action) && targets.length === 1) showConflicts(id);
        }),
      );
      if (failed.length) notify(`Could not ${name === "force" ? "force push" : name} ${failed.join("\n")}`, true);
      else if (!silent) ctx.clearProblem();
    },
    // Both sides have commits the other one lacks.
    integrate(repo: Repo, why?: string): Promise<void> | void {
      const { ahead, behind, remote, target } = tracking(repo);
      if (!behind) return;
      if (!ahead) return act.sync([repo], "pull");
      ask<{ how: "merge" | "rebase" | "force" }>({
        title: "Both sides have new commits",
        text: `${why ? why + " " : ""}You have ${plural(ahead, "commit")} that ${remote} does not have, and ${target} has ${plural(behind, "commit")} that you do not have.`,
        fields: [
          {
            name: "how",
            type: "choice",
            value: "merge",
            options: [
              { value: "merge", label: "Merge", hint: "Combine both and add a merge commit." },
              { value: "rebase", label: "Rebase", hint: "Put your commits on top of the new ones." },
              { value: "force", label: "Force push", hint: `Replace the commits on ${remote} with yours. Right after an amend or rebase this is what you want.` },
            ],
          },
        ],
        confirm: "Continue",
        run: async ({ how }) => {
          if (how === "force") return act.force(repo, true);
          void act.sync([repo], how);
        },
      });
    },
    force(repo: Repo, asConfig?: boolean): FormConfig | void {
      const { target, behind } = tracking(repo);
      const config: FormConfig = {
        title: `Force push to ${target}?`,
        text: `${behind ? `${plural(behind, "commit")} on the remote will be replaced. ` : ""}Merge Deck stops if somebody pushed since your last fetch.`,
        confirm: "Force push",
        danger: true,
        remember: "force",
        run: async () => void act.sync([repo], "force"),
      };
      return asConfig && !getSettings().silent.force ? config : void ask(config);
    },
  };
  return act;
}
