import { useSyncExternalStore } from "react";
import type { Client, Repo } from "../types";

// What Merge Deck found inside of repositories: their own logos, made small, and their kind.
// It is kept between starts, so avatars are there with the first paint and never change in front of people.
const storageKey = "relay.avatars.v1";
const SIZE = 152;
const LARGEST = 3e6;
export interface FoundPicture {
  file: string;
  url: string;
  full: boolean;
  dark: boolean;
  deep: boolean;
}
export interface Found {
  kind: string | null;
  pictures: FoundPicture[];
}
let found: Record<string, Found | undefined> = {};
try {
  found = JSON.parse(localStorage.getItem(storageKey)!) ?? {};
} catch {
  // Storage may be unavailable in a private window.
}
const readers = new Set<() => void>();
const subscribe = (read: () => void) => {
  readers.add(read);
  return () => void readers.delete(read);
};
export const useFound = (path: string) => useSyncExternalStore(subscribe, () => found[path]);

const types: Record<string, string> = { svg: "image/svg+xml", png: "image/png", ico: "image/x-icon", webp: "image/webp", jpg: "image/jpeg", jpeg: "image/jpeg" };

// Draws a picture small and square. Wide lettering and tiny pictures make no good avatar.
async function shrink(bytes: ArrayBuffer, file: string): Promise<FoundPicture | null> {
  const type = types[file.split(".").pop()!.toLowerCase()];
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: w, naturalHeight: h } = image;
    const vector = type === types.svg;
    if (!w || !h || Math.max(w / h, h / w) > 1.5 || (!vector && Math.max(w, h) < 32)) return null;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const pen = canvas.getContext("2d", { willReadFrequently: true })!;
    const scale = SIZE / Math.max(w, h);
    pen.drawImage(image, (SIZE - w * scale) / 2, (SIZE - h * scale) / 2, w * scale, h * scale);
    const { data } = pen.getImageData(0, 0, SIZE, SIZE);
    let solid = 0;
    let light = 0;
    let deep = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      solid++;
      const glow = data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11;
      if (glow > 200) light++;
      if (glow < 70) deep++;
    }
    const share = solid / (SIZE * SIZE);
    if (share < 0.03) return null;
    // Pictures with a background of their own fill the avatar. Of the others, light ones need a dark plate and deep ones a light one.
    const full = share > 0.75;
    return { file, url: canvas.toDataURL("image/png"), full, dark: !full && light / solid > 0.7, deep: !full && deep / solid > 0.5 };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function look(client: Client, { id, path }: Repo) {
  const { pictures = [], kind = null }: { pictures?: string[]; kind?: string | null } = (await client.git("look", { id })) ?? {};
  const good: FoundPicture[] = [];
  for (const file of pictures) {
    const bytes = await client.content?.(id, null, file).catch(() => null);
    const picture = bytes && bytes.byteLength < LARGEST && (await shrink(bytes, file));
    if (picture && !good.some((p) => p.url === picture.url)) good.push(picture);
    if (good.length === 3) break;
  }
  const next = { kind, pictures: good };
  if (JSON.stringify(next) === JSON.stringify(found[path])) return;
  found = { ...found, [path]: next };
  readers.forEach((read) => read());
}

// Looks into every repository once per start, one after another and only when nothing else is going on.
const seen = new Set<string>();
let queue: Promise<void> = Promise.resolve();
export function discover(client: Client, repos: Repo[]) {
  const fresh = repos.filter((r) => !r.missing && !seen.has(r.path));
  if (!fresh.length) return;
  for (const repo of fresh) {
    seen.add(repo.path);
    queue = queue.then(() => look(client, repo)).catch(() => {});
  }
  queue = queue.then(() => {
    try {
      const known = Object.fromEntries(Object.entries(found).filter(([path]) => seen.has(path)));
      localStorage.setItem(storageKey, JSON.stringify(known));
    } catch {
      // Without storage they are found again at the next start.
    }
  });
}
