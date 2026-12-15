// Launch a separate Tauri build against a throwaway repository. The clock
// starts before process launch, after the build and fixture preparation.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createInterface } from "node:readline";

const windows = process.platform === "win32";
const release = process.argv.includes("--release");
const profile = release ? "release" : "debug";
const config = JSON.stringify({
  identifier: "app.relay.benchmark",
  productName: "Relay Benchmark",
});
execFileSync(
  process.execPath,
  [
    "node_modules/@tauri-apps/cli/tauri.js",
    "build",
    "--no-bundle",
    ...(release ? [] : ["--debug"]),
    "--config",
    config,
    "--features",
    "benchmark",
  ],
  { stdio: "inherit", env: { ...process.env, VITE_RELAY_BENCH: "1" } },
);

function residentMiB(pid) {
  const value = windows
    ? Number(
        execFileSync("powershell.exe", [
          "-NoProfile",
          "-Command",
          `(Get-Process -Id ${pid}).WorkingSet64`,
        ]),
      ) / 1024
    : Number(execFileSync("ps", ["-p", String(pid), "-o", "rss="]));
  if (!value) throw Error("Host memory sample unavailable");
  return Number((value / 1024).toFixed(1));
}

const temp = mkdtempSync(join(tmpdir(), "relay-bench-"));
try {
  const repo = join(temp, "example");
  execFileSync("git", ["init", "-q", repo]);
  for (let i = 0; i < 1000; i++) {
    const name = String(i).padStart(4, "0") + ".txt";
    writeFileSync(
      join(repo, name),
      ("Example " + name + "\n").repeat(i < 2 ? 10000 : 1),
    );
  }
  const registry = join(temp, "repositories.json");
  writeFileSync(registry, JSON.stringify([repo]));
  const bin = resolve(
    "src-tauri",
    "target",
    profile,
    windows ? "relay.exe" : "relay",
  );
  const start = performance.now();
  const app = spawn(bin, [], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, RELAY_BENCH_REGISTRY: registry },
  });
  const timeout = setTimeout(() => app.kill(), 30000);
  const exit = new Promise((resolve, reject) => {
    app.on("error", reject);
    app.on("exit", resolve);
  });
  let startup, memory, timings;
  try {
    for await (const line of createInterface({ input: app.stdout })) {
      if (!line.startsWith("RELAY_SAMPLE ")) continue;
      const result = JSON.parse(line.slice(13));
      if (result === "ready") {
        startup = Math.round(performance.now() - start);
      } else {
        timings = result;
        memory = residentMiB(app.pid);
        break;
      }
    }
  } finally {
    clearTimeout(timeout);
    app.kill();
    await exit;
  }
  if (!startup || timings?.length !== 21)
    throw Error("Desktop benchmark did not finish");
  const [first, ...warm] = timings;
  warm.sort((a, b) => a - b);
  console.log({
    profile,
    platform: process.platform,
    firstDiffFromLaunchMs: startup,
    uncachedFileSwitchMs: first,
    cachedFileSwitchMedianMs: (warm[9] + warm[10]) / 2,
    cachedFileSwitchP95Ms: warm[Math.ceil(warm.length * 0.95) - 1],
    cachedSamples: warm.length,
    hostResidentMiB: memory,
  });
  console.log(
    "Host RSS excludes separate WebView, GPU and Git processes. File switches include two animation frames.",
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
