// Writes latest.json, which tells installed apps about a release. The release workflow runs it:
// node scripts/update-manifest.mjs <folder with installers> <tag> <owner/repository>
// It gives the installers the names GitHub would give them, because the links have to match.
import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

const [folder, tag, repository] = process.argv.slice(2);
// Which file each kind of installation replaces itself with.
const kinds = [
  [/\.app\.tar\.gz$/, ["darwin-aarch64", "darwin-x86_64"]],
  [/-setup\.exe$/, ["windows-x86_64"]],
  [/\.AppImage$/, ["linux-x86_64"]],
  [/\.deb$/, ["linux-x86_64-deb"]],
];
const files = readdirSync(folder, { recursive: true }).map((file) => join(folder, file));
const platforms = {};
for (const [pattern, names] of kinds) {
  const found = files.filter((file) => pattern.test(file));
  if (found.length !== 1) throw Error(`Expected one file for ${names.join(" and ")}, but found ${found.length}`);
  const [file] = found;
  const signature = readFileSync(file + ".sig", "utf8").trim();
  const name = basename(file).replaceAll(" ", ".");
  renameSync(file, join(dirname(file), name));
  const url = `https://github.com/${repository}/releases/download/${tag}/${name}`;
  for (const platform of names) platforms[platform] = { signature, url };
}
const manifest = { version: tag.replace(/^v/, ""), pub_date: new Date().toISOString(), platforms };
writeFileSync(join(folder, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
