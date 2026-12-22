import { RepositoryCache } from "./desktop/cache";

// A pretend Git backend, so people can try Relay without opening their own work.
// It answers the same calls as the desktop client.
const hunk = (at, title, text, staged = false) => {
  const lines = text.replace(/^\n|\n$/g, "").split("\n");
  const size = (skip) => lines.filter((l) => l[0] !== skip).length;
  const start = (n) => (n ? at : 0) + "," + n;
  return {
    staged,
    text: `@@ -${start(size("+"))} +${start(size("-"))} @@ ${title}\n${lines.join("\n")}\n`,
  };
};
const patch = (name, hunks, added) =>
  `diff --git a/${name} b/${name}\n--- ${added ? "/dev/null" : "a/" + name}\n+++ b/${name}\n` +
  hunks.map((h) => h.text).join("");
const file = (name, ...hunks) => ({ name, hunks });
const commit = (time, title, name, text) => ({
  time,
  title,
  diff: patch(name, [hunk(12, "", text)]),
});

function data() {
  const feature = "feature/scan-history";
  return [
    {
      name: "Admin panel",
      branch: feature,
      branches: ["main", "develop", feature],
      ahead: 1,
      files: [
        file(
          "src/pages/products/ProductTable.tsx",
          hunk(
            18,
            "export function ProductTable()",
            `
   const { data, isLoading } = useProducts(filters);
-  const columns = [nameColumn, barcodeColumn];
+  const columns = [nameColumn, barcodeColumn, statusColumn];
 
   if (isLoading) return <TableSkeleton />;`,
            true,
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
        ),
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
          "3 hours ago",
          "Add review status filter",
          "src/pages/reviews/Filters.tsx",
          ' export const filters = [\n+  "pending",\n   "approved",\n ];',
        ),
        commit(
          "yesterday",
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
          "1 hour ago",
          "Store scans locally",
          "lib/data/scan_store.dart",
          "+final box = await Hive.openBox<ScanEntry>('scans');\n return ScanStore(box);",
        ),
        commit(
          "yesterday",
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
          "4 days ago",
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
        commit("2 weeks ago", "Add Git aliases", ".gitconfig", "+[alias]\n+  st = status"),
      ],
    },
  ].map((repo, id) => ({
    id,
    ahead: 0,
    behind: 0,
    incoming: 0,
    fetched: Math.floor(Date.now() / 1000) - 120,
    published: new Set(repo.branches),
    ...repo,
  }));
}

export function sampleClient() {
  const repos = data();
  const hash = (repo, i) =>
    (repo.id + 1).toString(16) + (repo.commits.length - i).toString(16).padStart(39, "0");
  const pick = (repo, name, staged) =>
    repo.files
      .find((f) => f.name === name)
      ?.hunks.filter((h) => h.staged === staged) ?? [];
  return {
    sample: true,
    cache: new RepositoryCache(),
    load: async () => ({
      repos: repos.map(({ id, name }) => ({ id, name, path: "/sample/" + name })),
      projects: [{ id: 0, name: "Halal Scanner", repos: [0, 1, 2] }],
    }),
    saveProjects: async () => {},
    watch: () => () => {},
    async status(id) {
      const repo = repos[id];
      const published = repo.published.has(repo.branch);
      const files = [true, false].flatMap((staged) =>
        repo.files
          .filter((f) => f.hunks.some((h) => h.staged === staged))
          .map((f) => ({
            name: f.name,
            staged,
            status: !f.added ? "M" : staged ? "A" : "?",
          })),
      );
      return {
        branch: repo.branch,
        files: files.sort((a, b) => a.name.localeCompare(b.name)),
        count: repo.files.length,
        unborn: false,
        upstream: published ? "origin/" + repo.branch : null,
        ahead: published ? repo.ahead : 0,
        behind: published ? repo.behind : 0,
        remotes: ["origin"],
        fetched: repo.fetched,
      };
    },
    async sync(id, action) {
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
    branches: async (id) => [...repos[id].branches],
    async switchBranches(ids, branch, create) {
      for (const id of ids) {
        if (create) repos[id].branches.unshift(branch);
        repos[id].branch = branch;
      }
      return [];
    },
    history: async (id) =>
      repos[id].commits.map(({ title, time }, i) => ({
        title,
        time,
        hash: hash(repos[id], i),
      })),
    async preview(id, name, commitHash, staged = false) {
      const repo = repos[id];
      if (commitHash)
        return repo.commits.find((_, i) => hash(repo, i) === commitHash).diff;
      const added = repo.files.find((f) => f.name === name)?.added;
      return patch(name, pick(repo, name, staged), added);
    },
    async applyHunk(id, name, staged, expected) {
      pick(repos[id], name, staged).find((h) => h.text === expected).staged =
        !staged;
    },
    async stage(id, name, staged) {
      for (const h of pick(repos[id], name, !staged)) h.staged = staged;
    },
    async stageAll(id, staged) {
      for (const f of repos[id].files)
        for (const h of f.hunks) h.staged = staged;
    },
    async commit(id, message) {
      const repo = repos[id];
      const diff = repo.files
        .filter((f) => f.hunks.some((h) => h.staged))
        .map((f) => patch(f.name, pick(repo, f.name, true), f.added))
        .join("");
      repo.commits.unshift({
        time: "just now",
        title: message.split("\n")[0],
        diff,
      });
      for (const f of repo.files) f.hunks = f.hunks.filter((h) => !h.staged);
      repo.files = repo.files.filter((f) => f.hunks.length);
      repo.ahead++;
    },
  };
}
