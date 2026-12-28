import { type MouseEvent, useEffect, useRef, useState } from "react";
import { Check, Ellipsis } from "lucide-react";
import Avatar from "../ui/Avatar";
import { Form, Frame } from "./Dialog";
import { splitMessage } from "../app/actions";
import { hostOf, plural, problem, short, tracking } from "../data/repo";
import type { NewPull, Pull, Pulls as Found, PullStep, PullWay } from "../data/api";
import type { FormConfig, FormField, FormValues, MenuItems, Next, Problem, Repo, ViewArgs, ViewProps } from "../types";

type Answers = Record<number, { found?: Found; error?: Problem }>;

const signedIn: Record<string, string> = {
  saved: "Signed in with the token you saved",
  cli: "Signed in through the command line tool",
  git: "Signed in with what Git uses",
};
const wayNames: Record<PullWay, [label: string, hint: string]> = {
  merge: ["Merge", "Keeps every commit and adds a merge commit."],
  squash: ["Squash", "Turns everything into one commit."],
  rebase: ["Rebase", "Puts the commits on top, without a merge commit."],
};

/** The one thing worth knowing about a pull request, and how it looks. */
export function stateOf(pull: Pull): [text: string, look: "" | "good" | "bad" | "wait"] {
  const needed = pull.checks.filter((c) => !c.optional);
  const failed = needed.filter((c) => c.state === "failed").length;
  const waiting = needed.filter((c) => c.state === "waiting").length;
  if (pull.conflicts) return ["Has conflicts", "bad"];
  if (failed) return [plural(failed, "check") + " failed", "bad"];
  if (pull.review === "changes") return ["Changes requested", "bad"];
  if (pull.draft) return ["Draft", ""];
  if (pull.auto) return ["Merges by itself", "wait"];
  if (waiting) return [`Waiting for ${plural(waiting, "check")}`, "wait"];
  if (pull.review === "approved") return ["Approved", "good"];
  return ["Not reviewed yet", ""];
}

/** One pull request of a repository. */
interface Part {
  repo: Repo;
  found: Found;
  pull: Pull;
}

// The same branch in several repositories is one piece of work, so it is one row.
function together(parts: Part[]) {
  const rows = new Map<string, Part[]>();
  for (const part of parts) {
    const key = part.pull.fork ? `${part.repo.id}#${part.pull.number}` : part.pull.source;
    rows.set(key, [...(rows.get(key) ?? []), part]);
  }
  return [...rows.values()];
}

const urgency = { bad: 3, wait: 2, "": 1, good: 0 };
/** The state of the part that needs the most. */
const worst = (parts: Part[]) => parts.map((p) => stateOf(p.pull)).reduce((a, b) => (urgency[b[1]] > urgency[a[1]] ? b : a));

const checkWords = { ok: "passed", waiting: "waiting", failed: "failed" };
const describe = ({ repo, pull }: Part) =>
  [
    `${repo.name} #${pull.number}: ${stateOf(pull)[0]}`,
    `${pull.source} into ${pull.target}`,
    ...pull.checks.map((c) => `${c.name}: ${checkWords[c.state]}${c.optional ? " (optional)" : ""}`),
  ].join("\n");

export function Pulls({ client, act, ask, notify, openMenu, manage, close }: ViewProps & ViewArgs["pulls"]) {
  const [answers, setAnswers] = useState<Answers>({});
  const repos = manage.group.filter(hostOf);
  const others = manage.group.filter((r) => r.status && !hostOf(r));
  const load = (repo: Repo) =>
    client.git("pulls", { id: repo.id, remote: tracking(repo).remote! }).then(
      (found) => setAnswers((all) => ({ ...all, [repo.id]: { found } })),
      (e) => setAnswers((all) => ({ ...all, [repo.id]: { error: problem(e) } })),
    );
  // Right after the start, Git may still be reading some of the repositories.
  const asked = useRef(new Set<number>());
  useEffect(() => {
    for (const repo of repos) {
      if (asked.current.has(repo.id)) continue;
      asked.current.add(repo.id);
      void load(repo);
    }
  }, [repos.map((r) => r.id).join()]);
  const again = () => act.openView("pulls");

  const signIn = (repo: Repo) => {
    const azure = hostOf(repo) === "Azure DevOps";
    ask<{ token: string }>({
      title: `Sign in to ${hostOf(repo)}`,
      text: azure
        ? "Paste a personal access token that may read and write code. Signing in with “az login” or with Git works as well, and then you need no token."
        : "Paste an access token that may read and write code and pull requests. Signing in with “gh auth login” or with Git works as well, and then you need no token.",
      fields: [{ name: "token", type: "password", label: "Access token", hint: "It goes to the password store Git uses, and only this website gets to see it." }],
      confirm: "Sign in",
      working: "Checking…",
      validate: ({ token }) => !token.trim(),
      run: async ({ token }) => {
        const kept = await client.git("saveToken", { id: repo.id, remote: tracking(repo).remote!, token });
        if (!kept) notify("Git has no password store here, so the token is forgotten when you close Merge Deck.");
        again();
      },
    });
  };
  const forget = (repo: Repo) =>
    client.git("forgetToken", { id: repo.id, remote: tracking(repo).remote! }).then(
      () => (notify("Forgot the token"), load(repo)),
      (e) => notify(problem(e).text, true),
    );

  const itemsFor = ({ repo, found, pull }: Part): MenuItems => {
    const { site } = found;
    const { remote } = tracking(repo);
    const step = (step: PullStep) => client.git("actOnPull", { id: repo.id, remote: remote!, number: pull.number, head: pull.head, step });
    const now = (work: PullStep, said: string, back?: PullStep) =>
      step(work).then(
        () => {
          notify(said, false, back && { label: "Undo", run: () => step(back).then(() => void load(repo), (e) => notify(problem(e).text, true)) });
          return load(repo);
        },
        (e) => notify(problem(e).text, true),
      );
    return [
      { text: `Open on ${site}`, run: () => client.git("browse", { url: pull.url }).catch((e) => notify(problem(e).text, true)) },
      { text: "Copy link", run: () => act.copy(pull.url, "the link") },
      {
        text: "Check out its branch",
        off: pull.fork || repo.status?.branch === pull.source || !!repo.status?.operation,
        run: async () => {
          close();
          await act.sync([repo], "fetch");
          await act.switchFromMenu([repo.id], pull.source);
        },
      },
      null,
      {
        text: "Approve…",
        off: pull.mine || pull.approved || pull.draft,
        run: () =>
          ask({
            title: `Approve “${pull.title}”?`,
            text: `You approve it as it is at ${short(pull.head)}. ${pull.author} gets to know.`,
            confirm: "Approve",
            run: async () => {
              await step({ do: "approve" });
              again();
            },
          }),
      },
      pull.draft && { text: "Ready for review", run: () => now({ do: "ready" }, "Reviewers can look at it now") },
      pull.auto
        ? { text: "Do not merge by itself", run: () => now({ do: "hold" }, "It waits for you now") }
        : { text: "Merge…", off: pull.draft || pull.conflicts || !found.ways.length, run: () => ask(merging(repo, found, pull, step)) },
      null,
      { text: "Close without merging", danger: true, run: () => now({ do: "close" }, `Closed “${pull.title}”`, { do: "reopen" }) },
    ];
  };
  const menu = (e: MouseEvent<HTMLElement>, parts: Part[]) =>
    openMenu(
      e,
      parts.length > 1
        ? parts.map((part) => ({ text: part.repo.name, hint: stateOf(part.pull)[0], items: itemsFor(part).filter((item) => item !== false) }))
        : itemsFor(parts[0]),
    );
  const signInItems = (repo: Repo, { from }: Found): MenuItems => [
    { text: from ? signedIn[from] : "Signed in", off: true },
    null,
    { text: "Use another token…", run: () => signIn(repo) },
    ...(from === "saved" ? [{ text: "Forget the token", run: () => forget(repo) }] : []),
  ];

  const merging = (repo: Repo, found: Found, pull: Pull, step: (step: PullStep) => Promise<boolean>): FormConfig<{ way: PullWay; tidy: boolean; wait: boolean }> => {
    const open = pull.checks.filter((c) => c.state !== "ok" && !c.optional);
    return {
      title: `Merge “${pull.title}”?`,
      text: `${pull.source} goes into ${pull.target} on ${found.site}.${open.length ? ` Not done yet: ${open.map((c) => c.name).join(", ")}.` : ""}`,
      fields: [
        {
          name: "way",
          type: "segments",
          value: found.ways[0],
          options: found.ways.map((value) => ({ value, label: wayNames[value][0], hint: wayNames[value][1] })),
        },
        ...(pull.fork ? [] : [{ name: "tidy" as const, type: "check" as const, label: "Delete the branch afterwards", value: true }]),
        ...(found.canWait && open.length ? [{ name: "wait" as const, type: "check" as const, label: "Wait for the checks and reviews first", value: true }] : []),
      ],
      confirm: "Merge",
      working: "Merging…",
      run: async ({ way, tidy, wait }) => {
        const done = await step({ do: "merge", way, tidy: !!tidy, wait: !!wait });
        notify(wait ? "It merges by itself once everything is done" : done ? `Merged “${pull.title}”` : `${found.site} is still merging it`);
        if (!wait) void act.sync([repo], "fetch", { silent: true });
        again();
      },
    };
  };

  const read = repos.flatMap((repo) => {
    const found = answers[repo.id]?.found;
    return found ? [{ repo, found }] : [];
  });
  const own = ({ repo, pull }: Part) => pull.source === repo.status?.branch && !pull.fork;
  const rows = together(read.flatMap(({ repo, found }) => found.list.map((pull) => ({ repo, found, pull })))).sort((a, b) => Number(b.some(own)) - Number(a.some(own)));
  const older = [...new Set(read.filter((r) => r.found.more).map((r) => r.found.site))];
  return (
    <Frame title="Pull requests" close={close} wide>
      <div className="settings pulls">
        {rows.length > 0 && (
          <div>
            {rows.map((parts) => {
              const { pull } = parts[0];
              const [text, look] = worst(parts);
              return (
                <button key={`${parts[0].repo.id}#${pull.number}`} className="option" title={parts.map(describe).join("\n\n")} onClick={(e) => menu(e, parts)}>
                  <span className="mark">{parts.some(own) && <Check aria-label="Your current branch" />}</span>
                  <span className="names">
                    <b>{pull.title}</b>
                    <small>{pull.author}</small>
                  </span>
                  <span className={"state " + look}>{look || pull.draft ? text : ""}</span>
                  {manage.group.length > 1 && (
                    <span className="in">
                      {parts.map((part) => (
                        <span key={part.pull.number} className={parts.length > 1 ? stateOf(part.pull)[1] : ""}>
                          <Avatar repo={part.repo} size={18} />
                        </span>
                      ))}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
        {repos.map((repo) => {
          const error = answers[repo.id]?.error;
          if (!error) return null;
          return error.code === "signin" ? (
            <p key={repo.id} className="sign-in">
              <Avatar repo={repo} size={18} />
              <span>{error.text}</span>
              <button className="plain" onClick={() => signIn(repo)}>
                Sign in…
              </button>
            </p>
          ) : (
            <div key={repo.id} role="alert">
              {repo.name}: {error.text}
            </div>
          );
        })}
        {repos.some((repo) => !answers[repo.id]) ? <span className="late">Loading…</span> : read.length > 0 && !rows.length && <p className="dim">Nothing is open.</p>}
        {older.length > 0 && <p className="dim">Older ones are on {older.join(" and ")}.</p>}
        {!repos.length && <p>Merge Deck knows pull requests on Azure DevOps and GitHub. No repository here has a remote on either of them.</p>}
        {repos.length > 0 && others.length > 0 && <p className="dim">Not on Azure DevOps or GitHub: {others.map((r) => r.name).join(", ")}</p>}
      </div>
      <div className="buttons">
        {read.length > 0 && (
          <button
            className="icon"
            aria-label="Sign-in"
            title="Sign-in"
            onClick={(e) => openMenu(e, read.length > 1 ? read.map(({ repo, found }) => ({ text: repo.name, items: signInItems(repo, found) })) : signInItems(read[0].repo, read[0].found))}
          >
            <Ellipsis />
          </button>
        )}
        <span className="grow" />
        <button className="plain" onClick={() => close()}>
          Close
        </button>
        <button className="primary" disabled={!repos.length} onClick={() => act.openView("newPull", { repo: hostOf(manage.repo) ? manage.repo : repos[0] })}>
          <span>New pull request…</span>
        </button>
      </div>
    </Frame>
  );
}

/** One repository that has something for a pull request. */
interface Ready {
  repo: Repo;
  remote: string;
  main: string;
  commits: number;
}

// "feature/scan-history" becomes "Scan history".
const wordsOf = (branch: string) => {
  const words = branch.split("/").pop()!.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const numbersIn = (text: string) => (text.match(/\d+/g) ?? []).map(Number);

/** The same branch in several repositories is one piece of work, so all of them can get one at once. */
export function NewPullRequest({ client, act, notify, manage, close, repo }: ViewProps & ViewArgs["newPull"]) {
  const [ready, setReady] = useState<{ list: Ready[]; left: string[]; summary: string; body: string } | null>(null);
  const branch = repo.status!.branch;
  useEffect(() => {
    const same = [repo, ...manage.group.filter((r) => r.id !== repo.id && r.status?.branch === branch)];
    const left: string[] = [];
    const look = async (r: Repo): Promise<Ready | null> => {
      const no = (why: string) => (left.push(`${r.name}: ${why}`), null);
      const { remote, canSync } = tracking(r);
      if (!hostOf(r) || !remote || !canSync) return no(r.status?.unborn || r.status?.detached ? "No branch is checked out." : "It is not on Azure DevOps or GitHub.");
      if (r.status!.operation) return no(`A ${r.status!.operation.kind} is still in progress.`);
      try {
        const { main } = await client.git("branches", { id: r.id });
        if (!main) return no("Its default branch is not known. Fetch it first.");
        if (main === branch) return no(`${branch} is the default branch. Create a branch for your work first.`);
        const { ahead } = await client.git("compare", { id: r.id, other: `refs/remotes/${remote}/${main}` });
        return ahead ? { repo: r, remote, main, commits: ahead } : no(`${branch} has no commits that ${main} does not have.`);
      } catch (e) {
        return no(problem(e).text);
      }
    };
    void Promise.all(same.map(look)).then(async (found) => {
      const list = found.filter((r) => r !== null);
      let draft = { summary: wordsOf(branch), body: "" };
      // A single commit already says it all.
      if (list[0]?.commits === 1)
        draft = await client.git("details", { id: list[0].repo.id, from: null, to: list[0].repo.status!.head }).then((d) => splitMessage(d.message), () => draft);
      setReady({ list, left, summary: draft.summary, body: draft.body });
    });
  }, []);
  if (!ready)
    return (
      <Frame title="New pull request" close={close}>
        <span className="late">Loading…</span>
      </Frame>
    );
  const { list, left, summary, body } = ready;
  const notes = left.length > 0 && <p>{left.join("\n")}</p>;
  if (!list.length)
    return <Form client={client} close={close} config={{ title: "Nothing to open a pull request for", text: notes, confirm: "Close", cancel: "", run: async () => {} }} />;
  const several = list.length > 1;
  const unsent = list.filter((r) => !tracking(r.repo).published || tracking(r.repo).ahead);
  const azure = list.some((r) => hostOf(r.repo) === "Azure DevOps");
  const chosen = (values: FormValues) => list.filter((r) => !several || String(values.repos).split(" ").includes(String(r.repo.id)));
  const fields: FormField[] = [
    ...(several
      ? [
          {
            name: "repos",
            type: "repos" as const,
            value: list.map((r) => r.repo.id).join(" "),
            options: list.map((r) => ({ value: String(r.repo.id), label: r.repo.name, hint: `${plural(r.commits, "commit")} into ${r.main}`, repo: r.repo })),
          },
        ]
      : []),
    { name: "title", label: "Title", value: summary },
    { name: "body", label: "Description", type: "long", rows: 5, value: body },
    { name: "target", label: "Merge into", value: several ? "" : list[0].main, placeholder: "Default branch" },
    ...(azure ? [{ name: "work", label: "Work items", placeholder: "1204, 1210" }] : []),
    { name: "draft", type: "check", label: "Open as a draft", value: false },
  ];
  const config: FormConfig = {
    title: several ? `New pull requests for ${branch}` : `New pull request for ${branch}`,
    text: notes,
    fields,
    confirm: unsent.length ? "Push and open" : "Open",
    working: "Opening…",
    validate: (values) => !String(values.title).trim() || !chosen(values).length,
    run: async (values, progress): Promise<Next> => {
      const made: { ready: Ready; number: number; url: string }[] = [];
      const failed: string[] = [];
      const picked = chosen(values);
      const text = String(values.body).trim();
      await Promise.all(
        picked.map(async (r) => {
          const { id, name } = r.repo;
          const { published, ahead } = tracking(r.repo);
          try {
            if (!published || ahead) await act.perform(id, () => client.git("sync", { id, action: published ? "push" : "publish", remote: r.remote, branch, silent: false }, progress));
            const pull: NewPull = {
              title: String(values.title),
              body: text,
              source: branch,
              target: String(values.target).trim() || r.main,
              draft: !!values.draft,
              workItems: hostOf(r.repo) === "Azure DevOps" ? numbersIn(String(values.work ?? "")) : [],
            };
            made.push({ ready: r, ...(await client.git("createPull", { id, remote: r.remote, new: pull })) });
          } catch (e) {
            failed.push(`${name}: ${problem(e).text}`);
          }
        }),
      );
      // Nothing happened yet, so the form stays for another try.
      if (!made.length) throw failed.join("\n");
      // Reviewers of one part should find the others.
      if (made.length > 1) {
        const links = made.map((m) => `- ${m.ready.repo.name}: ${m.url}`).join("\n");
        const full = [text, "Belongs together with:\n" + links].filter(Boolean).join("\n\n");
        const linked = await Promise.allSettled(
          made.map((m) => client.git("actOnPull", { id: m.ready.repo.id, remote: m.ready.remote, number: m.number, head: "", step: { do: "describe", body: full } })),
        );
        if (linked.some((l) => l.status === "rejected")) failed.push("The links between them could not be added everywhere.");
      }
      const said = `Opened ${plural(made.length, "pull request")}`;
      const show = { label: "Show", run: () => (made.length > 1 ? act.openView("pulls") : client.git("browse", { url: made[0].url }).catch((e) => notify(problem(e).text, true))) };
      notify([said, ...failed].join("\n"), failed.length > 0, show);
    },
  };
  return <Form client={client} close={close} config={config} />;
}
