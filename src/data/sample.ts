import { RepositoryCache } from "./cache";
import { ADD, CONTEXT, DEL, marksOf, parse, rangesOf, textOf } from "../diff/model";
import type { Answer, Args, Command, Git, Range } from "./api";
import type { Client } from "../types";

interface SampleFile {
  name: string;
  hunks: string[];
  staged: Range[];
  added?: boolean;
}
interface SampleCommit {
  time: number;
  title: string;
  message?: string;
  author: string;
  files: { name: string; raw: string; added?: boolean }[];
  /** The files before a commit that was made here, to take it back. */
  before?: SampleFile[];
}
interface SampleRepo {
  id: number;
  name: string;
  branch: string;
  branches: string[];
  files: SampleFile[];
  commits: SampleCommit[];
  ahead: number;
  behind: number;
  incoming: number;
  fetched: number;
  published: Set<string>;
  undone?: { commit: SampleCommit; files: SampleFile[] };
}

// A pretend Git backend, so people can try Merge Deck without opening their own work.
// It answers the same calls as the desktop client.
const hunk = (at: number, title: string, text: string) => {
  const lines = text.replace(/^\n|\n$/g, "").split("\n");
  const size = (skip: string) => lines.filter((l) => l[0] !== skip).length;
  const start = (n: number) => (n ? at : 0) + "," + n;
  return `@@ -${start(size("+"))} +${start(size("-"))} @@ ${title}\n${lines.join("\n")}\n`;
};
const patch = (name: string, hunks: string[], added?: boolean) =>
  hunks.length
    ? `diff --git a/${name} b/${name}\n${added ? "new file mode 100644\n" : ""}--- ${added ? "/dev/null" : "a/" + name}\n+++ b/${name}\n` +
      hunks.join("")
    : "";
// `staged` holds the positions of staged lines among all changed lines.
const file = (name: string, ...hunks: string[]): SampleFile => ({ name, hunks, staged: [] });
const now = Math.floor(Date.now() / 1000);
const HOUR = 3600;
const commit = (hours: number, title: string, name: string, text: string): SampleCommit => ({
  time: now - hours * HOUR,
  title,
  author: hours % 2 ? "Sara Malik" : "You",
  files: [{ name, raw: patch(name, [hunk(12, "", text)]) }],
});

type Start = Pick<SampleRepo, "name" | "branch" | "branches" | "files" | "commits"> & Partial<SampleRepo>;
function data(): SampleRepo[] {
  const feature = "feature/scan-history";
  const partly = (f: SampleFile, ...staged: Range[]) => ({ ...f, staged });
  const repos: Start[] = [
    {
      name: "Admin panel",
      branch: feature,
      branches: ["main", "develop", feature],
      ahead: 1,
      files: [
        partly(file(
          "src/pages/products/ProductTable.tsx",
          hunk(
            18,
            "export function ProductTable()",
            `
   const { data, isLoading } = useProducts(filters);
-  const columns = [nameColumn, barcodeColumn];
+  const columns = [nameColumn, barcodeColumn, statusColumn];
 
   if (isLoading) return <TableSkeleton />;`,
          ),
          hunk(
            41,
            "export function ProductTable()",
            `
       columns={columns}
       rows={data.items}
+      onRowClick={(row) => openReview(row.id)}
       empty="No products found"
     />`,
          ),
        ), [0, 2]),
        file(
          "src/api/reviews.ts",
          hunk(
            1,
            "",
            `
 import { http } from "./http";
 
-export const getReviews = () => http.get("/reviews");
+export const getReviews = (status: ReviewStatus) =>
+  http.get("/reviews", { params: { status } });
 
 export const approve = (id: string) =>`,
          ),
        ),
      ],
      commits: [
        commit(
          3,
          "Add review status filter",
          "src/pages/reviews/Filters.tsx",
          ' export const filters = [\n+  "pending",\n   "approved",\n ];',
        ),
        commit(
          26,
          "Show barcode in product table",
          "src/pages/products/columns.ts",
          "+export const barcodeColumn = text('barcode');\n export const nameColumn = text('name');",
        ),
      ],
    },
    {
      name: "Mobile app",
      branch: feature,
      branches: ["main", "develop", feature, "fix/camera-permission"],
      files: [
        file(
          "lib/features/scanner/scan_screen.dart",
          hunk(
            32,
            "class _ScanScreenState",
            `
   Future<void> _onDetect(String barcode) async {
     final product = await repository.find(barcode);
+    await history.add(ScanEntry(product, DateTime.now()));
     if (!mounted) return;
     context.push('/product/\${product.id}');
   }`,
          ),
          hunk(
            58,
            "Widget build(BuildContext context)",
            `
         actions: [
+          IconButton(
+            icon: const Icon(Icons.history),
+            onPressed: () => context.push('/history'),
+          ),
           const TorchButton(),
         ],`,
          ),
        ),
        {
          added: true,
          ...file(
            "lib/features/history/history_screen.dart",
            hunk(
              1,
              "",
              `
+class HistoryScreen extends StatelessWidget {
+  const HistoryScreen({super.key});
+
+  @override
+  Widget build(BuildContext context) {
+    return const ScanHistoryList();
+  }
+}`,
            ),
          ),
        },
        file(
          "lib/router.dart",
          hunk(
            14,
            "final router = GoRouter(",
            `
     GoRoute(path: '/', builder: (_, __) => const ScanScreen()),
+    GoRoute(path: '/history', builder: (_, __) => const HistoryScreen()),
     GoRoute(path: '/settings', builder: (_, __) => const SettingsScreen()),`,
          ),
        ),
        file(
          "pubspec.yaml",
          hunk(
            21,
            "dependencies:",
            "\n   go_router: ^14.2.0\n+  hive_flutter: ^1.1.0\n   mobile_scanner: ^5.1.1",
          ),
        ),
      ],
      commits: [
        commit(
          1,
          "Store scans locally",
          "lib/data/scan_store.dart",
          "+final box = await Hive.openBox<ScanEntry>('scans');\n return ScanStore(box);",
        ),
        commit(
          26,
          "Add torch button to scanner",
          "lib/features/scanner/torch_button.dart",
          "-return const SizedBox.shrink();\n+return const TorchButton();",
        ),
      ],
    },
    {
      name: "Landing page",
      branch: "main",
      branches: ["main", "develop"],
      incoming: 2,
      files: [],
      commits: [
        commit(
          96,
          "Update app store links",
          "src/links.ts",
          "-export const store = '#';\n+export const store = '/download';",
        ),
      ],
    },
    {
      name: "Dotfiles",
      branch: "main",
      branches: ["main"],
      files: [
        file(
          ".zshrc",
          hunk(1, "", "\n-export EDITOR=vim\n+export EDITOR=nvim"),
        ),
      ],
      commits: [
        commit(336, "Add Git aliases", ".gitconfig", "+[alias]\n+  st = status"),
      ],
    },
  ];
  return repos.map((repo, id) => ({
    id,
    ahead: 0,
    behind: 0,
    incoming: 0,
    fetched: now - 120,
    published: new Set(repo.branches),
    ...repo,
  }));
}

// What is left of a file's patch once its staged lines are committed.
function without(file: SampleFile): SampleFile {
  const parsed = parse(patch(file.name, file.hunks, file.added));
  const gone = marksOf(file.staged, parsed.adds + parsed.dels);
  const rest: string[] = [];
  for (const h of parsed.hunks) {
    const lines: string[] = [];
    let changed = false;
    for (let row = h.row + 1; row < h.end; row++) {
      const kind = parsed.kinds[row];
      const done = kind !== CONTEXT && gone[parsed.order[row]];
      if (done && kind === DEL) continue;
      if (!done && kind !== CONTEXT) changed = true;
      lines.push((done || kind === CONTEXT ? " " : kind === ADD ? "+" : "-") + textOf(parsed, row));
    }
    if (changed) rest.push(hunk(h.now, h.title, lines.join("\n")));
  }
  return { ...file, hunks: rest, staged: [], added: file.added && !file.staged.length };
}

const refusal = "The sample cannot do this. Open one of your own repositories to try it.";

type Calls = { [K in Command]?: (args: Args<K> & {}) => Answer<K> | void };

export function sampleClient(): Client {
  const repos = data();
  const hash = (repo: SampleRepo, i: number) => (repo.id + 1).toString(16) + (repo.commits.length - i).toString(16).padStart(39, "0");
  const at = (repo: SampleRepo, id: string) => repo.commits.findIndex((_, i) => hash(repo, i) === id);
  const totalOf = (f: SampleFile) => {
    const parsed = parse(patch(f.name, f.hunks, f.added));
    return parsed.adds + parsed.dels;
  };
  const counts = (raw: string) => {
    const { adds, dels } = parse(raw);
    return { adds, dels };
  };
  // The commands that are missing here are refused.
  const calls: Calls = {
    status({ id }) {
      const repo = repos[id];
      const published = repo.published.has(repo.branch);
      const [last] = repo.commits;
      const files = repo.files.map((f) => {
        const total = totalOf(f);
        const staged = f.staged.reduce((n, [from, to]) => n + to - from, 0);
        return {
          name: f.name,
          code: !f.added ? "M" : staged ? "A" : "?",
          staged: staged > 0,
          unstaged: staged < total,
        };
      });
      return {
        head: hash(repo, 0),
        branch: repo.branch,
        detached: false,
        files: files.sort((a, b) => a.name.localeCompare(b.name)),
        unborn: false,
        upstream: published ? "origin/" + repo.branch : null,
        ahead: published ? repo.ahead : 0,
        behind: published ? repo.behind : 0,
        remotes: [{ name: "origin", url: "https://example.invalid/" + encodeURIComponent(repo.name) }],
        fetched: repo.fetched,
        operation: null,
        stashes: 0,
        rewritten: false,
        last: repo.ahead ? { hash: hash(repo, 0), title: last.title, time: last.time, merge: false } : null,
      };
    },
    diff({ id, file }) {
      const f = repos[id].files.find((f) => f.name === file.name)!;
      const raw = patch(f.name, f.hunks, f.added);
      return { raw, tag: raw, staged: file.staged && !file.unstaged ? [[0, totalOf(f)]] : f.staged };
    },
    stage({ id, files, staged }) {
      for (const f of repos[id].files) if (files.includes(f.name)) f.staged = staged ? [[0, totalOf(f)]] : [];
    },
    stageAll({ id, staged }) {
      for (const f of repos[id].files) f.staged = staged ? [[0, totalOf(f)]] : [];
    },
    stageLines({ id, file, lines }) {
      repos[id].files.find((f) => f.name === file)!.staged = lines;
    },
    discard({ id, files }) {
      const undo = { files: repos[id].files };
      repos[id].files = repos[id].files.filter((f) => !files.includes(f.name));
      return undo;
    },
    undoDiscard({ id, undo }) {
      repos[id].files = (undo as Pick<SampleRepo, "files">).files;
    },
    discardLines({ id, file, lines }) {
      const repo = repos[id];
      const f = repo.files.find((f) => f.name === file)!;
      const undo = structuredClone({ files: repo.files });
      const parsed = parse(patch(f.name, f.hunks, f.added));
      const gone = marksOf(lines, parsed.adds + parsed.dels);
      // Dropping an addition or keeping a removed line are the opposite of committing them.
      f.hunks = parsed.hunks.flatMap((h) => {
        const kept: string[] = [];
        let changed = false;
        for (let row = h.row + 1; row < h.end; row++) {
          const kind = parsed.kinds[row];
          const drop = kind !== CONTEXT && gone[parsed.order[row]];
          if (drop && kind === ADD) continue;
          changed ||= kind !== CONTEXT && !drop;
          kept.push((drop || kind === CONTEXT ? " " : kind === ADD ? "+" : "-") + textOf(parsed, row));
        }
        return changed ? [hunk(h.old, h.title, kept.join("\n"))] : [];
      });
      f.staged = [];
      repo.files = repo.files.filter((f) => f.hunks.length);
      return undo;
    },
    commit({ id, message, expected, options }) {
      const repo = repos[id];
      if (options.amend) throw refusal;
      if (options.stage) for (const f of repo.files) if (expected.includes(f.name)) f.staged = [[0, totalOf(f)]];
      const staged = repo.files.filter((f) => f.staged.length);
      repo.commits.unshift({
        time: Math.floor(Date.now() / 1000),
        title: message.split("\n")[0],
        message,
        author: "You",
        before: repo.files.map((f) => ({ ...f })),
        files: staged.map((f) => {
          // Committed is what stays when everything else is taken away.
          const total = totalOf(f);
          const rest = marksOf(f.staged, total).map((on) => (on ? 0 : 1));
          const copy = { ...f, staged: rangesOf(rest) };
          return { name: f.name, added: f.added, raw: patch(f.name, copy.staged.length ? without(copy).hunks : f.hunks, f.added) };
        }),
      });
      repo.files = repo.files.map((f) => (f.staged.length ? without(f) : f)).filter((f) => f.hunks.length);
      repo.ahead++;
    },
    undoCommit({ id }) {
      const repo = repos[id];
      if (!repo.commits[0].before) throw refusal;
      const { files } = repo;
      const [commit] = repo.commits.splice(0, 1);
      repo.undone = { commit, files };
      repo.files = commit.before!;
      repo.ahead--;
    },
    moveBack({ id }) {
      const repo = repos[id];
      const { commit, files } = repo.undone!;
      repo.commits.unshift(commit);
      repo.files = files;
      repo.ahead++;
    },
    authors: () => ["Sara Malik <sara@example.invalid>", "You <you@example.invalid>"],
    stashes: () => [],
    branches({ id }) {
      const repo = repos[id];
      return {
        main: "main",
        list: repo.branches.map((name, i) => ({ name, time: now - i * 30 * HOUR })),
      };
    },
    switch({ ids, to }) {
      for (const id of ids) {
        const repo = repos[id];
        if (to.create) repo.branches.unshift(to.branch);
        repo.branch = to.branch;
      }
      return [];
    },
    renameBranch({ id, from, to }) {
      const repo = repos[id];
      if (repo.branches.includes(to)) throw "This branch already exists.";
      repo.branches = repo.branches.map((name) => (name === from ? to : name));
      if (repo.branch === from) repo.branch = to;
    },
    deleteBranch({ id, branch }) {
      repos[id].branches = repos[id].branches.filter((name) => name !== branch);
      return hash(repos[id], 0);
    },
    sync({ id, action }) {
      const repo = repos[id];
      repo.fetched = Math.floor(Date.now() / 1000);
      if (action === "fetch") {
        repo.behind += repo.incoming;
        repo.incoming = 0;
      } else if (action === "pull") repo.behind = 0;
      else {
        repo.published.add(repo.branch);
        repo.ahead = 0;
      }
    },
    history({ id, only }) {
      const repo = repos[id];
      const text = only.search?.toLowerCase();
      const wanted = ({ title, author, files }: SampleCommit) =>
        (!text || (title + "\n" + author).toLowerCase().includes(text)) && (!only.file || files.some((f) => f.name === only.file));
      return {
        commits: repo.commits.flatMap((commit, i) => !wanted(commit) ? [] : [commit].map(({ title, time, author }) => ({
          title,
          time,
          author,
          email: "",
          parents: 1,
          tags: [],
          hash: hash(repo, i),
          ...(only.file && { file: only.file }),
        }))),
        local: repo.commits.slice(0, repo.ahead).map((_, i) => hash(repo, i)),
        more: false,
      };
    },
    details({ id, from, to }) {
      const repo = repos[id];
      const [first, last] = [at(repo, to), at(repo, from ?? to)];
      const { message, title, author, time } = repo.commits[first];
      return {
        message: message ?? title,
        committer: author,
        email: "",
        time,
        files: repo.commits.slice(first, last + 1).flatMap((c, i) =>
          c.files.map((f) => ({
            name: f.name,
            code: f.added ? "A" : "M",
            ...counts(f.raw),
            base: "",
            to: hash(repo, first + i),
          })),
        ),
      };
    },
    between({ id, to, file }) {
      const repo = repos[id];
      const { raw } = repo.commits[at(repo, to)].files.find((f) => f.name === file.name)!;
      return { raw, tag: raw, staged: [] };
    },
    identity: () => ({ name: "You", email: "you@example.invalid", defaultBranch: "main" }),
    tools: () => ({ editors: [], terminals: [] }),
    saveProjects() {},
  };
  return {
    sample: true,
    cache: new RepositoryCache(),
    load: async () => ({
      repos: repos.map(({ id, name }) => ({ id, name, path: "/sample/" + name })),
      projects: [{ id: 0, name: "Halal Scanner", repos: [0, 1, 2] }],
    }),
    watch: () => () => {},
    git: (async <K extends Command>(cmd: K, args?: Args<K>) => {
      const call = calls[cmd] as ((args?: Args<K>) => Answer<K> | void) | undefined;
      if (!call) throw refusal;
      return structuredClone(call(args) ?? null) as Answer<K>;
    }) as Git,
  };
}
