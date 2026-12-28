// The made-up project in the screenshots of the README: a hiking app with four repositories.
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = Math.floor(Date.now() / 1000);

/** One part of a patch. The counts of its lines follow from the text. */
function hunk(old, next, title, text) {
  const lines = text.replace(/^\n|\n$/g, "").split("\n").map((line) => line || " ");
  const count = (skip) => lines.filter((line) => line[0] !== skip).length;
  return `@@ -${old},${count("+")} +${next},${count("-")} @@ ${title}\n${lines.join("\n")}\n`;
}
const patch = (name, added, hunks) =>
  `diff --git a/${name} b/${name}\n${added ? "new file mode 100644\n" : ""}--- ${added ? "/dev/null" : "a/" + name}\n+++ b/${name}\n${hunks.join("")}`;
const changed = (name, ...hunks) => ({ name, code: "M", raw: patch(name, false, hunks) });
const added = (name, text) => ({ name, code: "?", raw: patch(name, true, [hunk(0, 1, "", text.replace(/^\n|\n$/g, "").replace(/^/gm, "+"))]) });
/** Only some of the changed lines are part of the next commit. */
const partly = (file, ...staged) => ({ ...file, staged });
const whole = (file) => ({ ...file, staged: true });

const people = { maya: "Maya Lindqvist", priya: "Priya Raman", tom: "Tom Okafor", jonas: "Jonas Weber", elena: "Elena Costa" };
let count = 0;
const commit = (ago, person, title, more = {}) => ({
  // Looks like a real hash and is the same in every run.
  hash: Array.from({ length: 5 }, (_, i) => (Math.imul(count * 5 + i + 11, 2654435761) >>> 0).toString(16).padStart(8, "0")).join("").slice(0, 40) + (count++, ""),
  parents: 1,
  author: people[person],
  email: "",
  time: now - ago,
  tags: [],
  title,
  message: title,
  files: [],
  ...more,
});

const feature = "feature/offline-maps";
const ios = {
  name: "iOS app",
  branch: feature,
  branches: ["main", feature, "release/3.8", "feature/trail-widget", "fix/gps-drift"],
  ahead: 2,
  files: [
    partly(
      changed(
        "Trailmark/Maps/MapDownloader.swift",
        hunk(12, 12, "import Foundation", `
 final class MapDownloader: ObservableObject {
     @Published private(set) var progress: [OfflineRegion.ID: Double] = [:]

-    private let session = URLSession.shared
+    private let session: URLSession
     private let store: RegionStore

-    init(store: RegionStore) {
+    init(store: RegionStore, session: URLSession = .background) {
         self.store = store
+        self.session = session
     }

-    func download(_ region: OfflineRegion) async throws {
-        let (file, _) = try await session.download(from: region.url)
-        try store.save(file, for: region)
+    /// Resumes where it stopped if the signal was lost on the trail.
+    func download(_ region: OfflineRegion) async throws {
+        let request = region.request(resumingAt: store.offset(of: region))
+        for try await part in session.parts(of: request) {
+            try store.append(part.data, to: region)
+            progress[region.id] = part.fraction
+        }
+        try store.verify(region, checksum: region.checksum)
     }`),
        hunk(47, 53, "final class MapDownloader: ObservableObject", `
     func remove(_ region: OfflineRegion) throws {
         try store.delete(region)
+        progress[region.id] = nil
     }

     var usedSpace: Measurement<UnitInformationStorage> {
-        .init(value: Double(store.size), unit: .bytes)
+        .init(value: Double(store.size), unit: .bytes).converted(to: .megabytes)
     }`),
      ),
      [0, 16],
    ),
    whole(added("Trailmark/Maps/OfflineRegion.swift", `
struct OfflineRegion: Identifiable, Codable {
    let id: UUID
    let name: String
    let checksum: String
}`)),
    changed("Trailmark/Views/SettingsView.swift", hunk(30, 30, "struct SettingsView: View", `
     Section("Storage") {
+        OfflineMapsRow(space: downloader.usedSpace)
         ClearCacheButton()
     }`)),
    whole(changed("Trailmark/Views/TrailDetailView.swift", hunk(64, 64, "struct TrailDetailView: View", `
     TrailHeader(trail: trail)
+    DownloadButton(region: trail.region)
     ElevationChart(points: trail.points)`))),
  ],
};
const api = {
  name: "API",
  branch: feature,
  branches: ["main", feature],
  ahead: 1,
  files: [
    added("internal/regions/bundle.go", `
package regions

// Bundle holds the map tiles of one region.
type Bundle struct {
	Slug     string
	Checksum string
}`),
    changed(
      "internal/regions/handler.go",
      hunk(24, 24, "type Handler struct", `
 func (h *Handler) Routes(r chi.Router) {
 	r.Get("/regions", h.list)
 	r.Get("/regions/{id}", h.show)
+	r.Get("/regions/{id}/bundle", h.bundle)
 }`),
      hunk(58, 59, "func (h *Handler) show", `
 	respond.JSON(w, http.StatusOK, region)
 }

+// bundle streams the map tiles of a region.
+// Phones resume it after they lose the signal.
+func (h *Handler) bundle(w http.ResponseWriter, r *http.Request) {
+	region, err := h.store.Find(r.Context(), id(r))
+	if err != nil {
+		respond.Error(w, err)
+		return
+	}
+	file, err := h.bundles.Open(region)
+	if err != nil {
+		respond.Error(w, err)
+		return
+	}
+	defer file.Close()
+
+	w.Header().Set("ETag", region.Checksum)
+	http.ServeContent(w, r, region.Slug, region.Updated, file)
+}
+
 func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
 	regions, err := h.store.All(r.Context())`),
    ),
    added("migrations/0042_region_checksums.sql", "\nalter table regions add column checksum text not null default '';"),
  ],
};
const web = {
  name: "Web app",
  branch: feature,
  branches: ["main", feature, "feature/trail-widget"],
  files: [
    added("src/lib/regions.ts", `
export const bundleUrl = (id: string) => \`/regions/\${id}/bundle\`;`),
    changed(
      "src/trails/DownloadButton.tsx",
      hunk(1, 1, "", `
 import { Button } from "../ui/Button";
+import { useRegion } from "../lib/regions";
+import { formatBytes } from "../lib/format";

-export function DownloadButton({ trail }: Props) {
+export function DownloadButton({ trail, onDone }: Props) {
+  const { region, progress, save } = useRegion(trail);
+
+  if (progress !== null) {
+    return <Progress value={progress} />;
+  }
+
   return (
-    <Button href={trail.gpxUrl}>Download GPX</Button>
+    <Button onClick={() => save().then(onDone)}>
+      Save for offline
+      <small>{formatBytes(region.size)}</small>
+    </Button>
   );
 }`),
      hunk(22, 33, "interface Props", `
 interface Props {
   trail: Trail;
+  onDone?: () => void;
 }`),
    ),
  ],
};
const design = {
  name: "Design system",
  branch: "main",
  branches: ["main"],
  behind: 2,
  stashes: 1,
  files: [],
};

// The same title at about the same time is one change in several repositories.
const chart = {
  message:
    "Show elevation while scrubbing the route\n\nDrag a finger along the chart to see height and distance at any point.\nThe map marker follows, so steep sections are easy to find.",
};
ios.commits = [
  commit(2 * HOUR, "maya", "Store map regions on the device"),
  commit(5 * HOUR, "maya", "List the regions around a trail"),
  commit(DAY + HOUR, "priya", "Show elevation while scrubbing the route", {
    ...chart,
    tags: ["v3.8.0"],
    files: [
      changed(
        "Trailmark/Route/ElevationChart.swift",
        hunk(18, 18, "import Charts", `
 struct ElevationChart: View {
     let points: [RoutePoint]
+    @Binding var selection: RoutePoint?

     var body: some View {
         Chart(points) { point in
             AreaMark(x: .value("Distance", point.distance),
                      y: .value("Elevation", point.elevation))
-                .foregroundStyle(.green)
+                .foregroundStyle(.trail.gradient)
+
+            if let selection {
+                RuleMark(x: .value("Distance", selection.distance))
+                    .annotation { ElevationLabel(point: selection) }
+            }
         }
+        .chartXSelection(value: $selection.distance(in: points))
+        .sensoryFeedback(.selection, trigger: selection)
         .frame(height: 160)
     }
 }`),
      ),
      { ...added("Trailmark/Route/ElevationLabel.swift", "\nstruct ElevationLabel: View {\n    let point: RoutePoint\n}"), code: "A" },
      changed("Trailmark/Route/RouteView.swift", hunk(40, 40, "struct RouteView: View", "\n-ElevationChart(points: route.points)\n+ElevationChart(points: route.points, selection: $selected)")),
    ],
  }),
  commit(DAY + 6 * HOUR, "tom", "Keep the screen on while navigating"),
  commit(2 * DAY + 2 * HOUR, "jonas", "Fix the compass on iPad in landscape"),
  commit(3 * DAY, "priya", "Add a widget with the next saved hike"),
  commit(3 * DAY + 5 * HOUR, "jonas", "Smooth GPS points under tree cover"),
  commit(5 * DAY, "maya", "Ask for location only when a hike starts"),
];
api.commits = [
  commit(3 * HOUR, "maya", "Return region sizes in megabytes"),
  commit(DAY + 9 * HOUR, "elena", "Cache trail photos for a week"),
  commit(3 * DAY + 5 * HOUR + 2 * MINUTE, "jonas", "Smooth GPS points under tree cover"),
  commit(6 * DAY, "tom", "Limit how often hikes can sync"),
];
web.commits = [
  commit(DAY + HOUR + 3 * MINUTE, "priya", "Show elevation while scrubbing the route", chart),
  commit(2 * DAY + 7 * HOUR, "elena", "Load trail photos in the order they appear"),
  commit(4 * DAY, "tom", "Translate trail grades into Italian"),
];
design.commits = [
  commit(DAY + HOUR + 6 * MINUTE, "priya", "Show elevation while scrubbing the route", chart),
  commit(4 * DAY + 5 * HOUR, "elena", "Add a color for steep trails"),
];
design.incoming = [
  commit(2 * HOUR, "elena", "Add an icon for saved maps"),
  commit(4 * HOUR, "tom", "Make buttons easier to hit with gloves"),
];

export const project = "Trailmark";
export const repos = [ios, api, web, design].map((repo) => ({ ahead: 0, behind: 0, stashes: 0, fetched: now - 4 * MINUTE, ...repo }));
