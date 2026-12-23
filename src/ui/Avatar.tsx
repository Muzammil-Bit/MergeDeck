import { memo, type SyntheticEvent, useState } from "react";
import { type Found, type FoundPicture, useFound } from "../data/avatars";
import { type AvatarChoice, useSettings } from "../data/settings";
import type { Repo } from "../types";

// Every repository has a small icon in a quiet colour, so it is found by its look and not only by its name.
// The icons are solid shapes on a 24 px grid. Shapes inside of others cut holes.
const dot = (x: number, y: number, r: number, ry = r) => `M${x - r} ${y}a${r} ${ry} 0 1 0 ${2 * r} 0a${r} ${ry} 0 1 0 ${-2 * r} 0z`;
const box = (x: number, y: number, w: number, h: number, r: number) =>
  `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
const star = (x: number, y: number, r: number) =>
  "M" + Array.from({ length: 10 }, (_, i) => {
    const size = i % 2 ? r * 0.48 : r;
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    return (x + size * Math.cos(angle)).toFixed(2) + " " + (y + size * Math.sin(angle)).toFixed(2);
  }).join("L") + "z";

const around = (x: number, y: number, r: number, turn: number) => (x + r * Math.cos(turn * 2 * Math.PI)).toFixed(2) + " " + (y + r * Math.sin(turn * 2 * Math.PI)).toFixed(2);
const gear = (x: number, y: number, r: number) =>
  "M" + Array.from({ length: 8 }, (_, i) => [[-0.044, 0.76], [-0.028, 1], [0.028, 1], [0.044, 0.76]].map(([turn, size]) => around(x, y, r * size, i / 8 + turn)).join("L")).join("L") + "z";
const rays = (x: number, y: number, from: number, to: number) => Array.from({ length: 8 }, (_, i) => "M" + around(x, y, from, i / 8) + "L" + around(x, y, to, i / 8)).join("");

// Name, solid shape and, for some, a thick line.
export const icons: Record<string, [name: string, solid: string, line?: string]> = {
  box: ["Box", "M12 2.8l7.6 4.2-7.6 4.2L4.4 7zM3.8 9l7.2 4v8.2l-7.2-4zM20.2 9L13 13v8.2l7.2-4z"],
  phone: ["Phone", box(6, 2.2, 12, 19.6, 3) + box(8.2, 5, 7.6, 11.6, 0.8) + dot(12, 19.2, 1)],
  globe: ["Globe", "", dot(12, 12, 8.6) + dot(12, 12, 3.8, 8.6) + "M3.6 12h16.8"],
  dashboard: ["Dashboard", box(3.2, 3.2, 8, 9.6, 2) + box(13, 3.2, 7.8, 5.6, 2) + box(3.2, 14.6, 8, 6.2, 2) + box(13, 10.6, 7.8, 10.2, 2)],
  window: ["Window", box(2.6, 4, 18.8, 16, 3) + box(4.8, 9.4, 14.4, 8.4, 1) + dot(6.6, 6.8, 1) + dot(9.8, 6.8, 1)],
  server: ["Server", box(3.2, 3.6, 17.6, 7.4, 2.2) + dot(7, 7.3, 1.2) + box(12.5, 6.5, 5, 1.6, 0.8) + box(3.2, 13, 17.6, 7.4, 2.2) + dot(7, 16.7, 1.2) + box(12.5, 15.9, 5, 1.6, 0.8)],
  database: ["Database", dot(12, 5.6, 8, 3) + "M4 8.2c1.5 1.6 4.5 2.4 8 2.4s6.5-.8 8-2.4v3.4c0 1.7-3.6 3-8 3s-8-1.3-8-3zM4 14.6c1.5 1.6 4.5 2.4 8 2.4s6.5-.8 8-2.4v3.6c0 1.7-3.6 3-8 3s-8-1.3-8-3z"],
  code: ["Code", "", "M7.8 6.8L2.8 12l5 5.2M16.2 6.8l5 5.2-5 5.2M13.8 4.5l-3.6 15"],
  terminal: ["Terminal", "", "M4.5 6l6 6-6 6M12.8 18.3h7"],
  cart: ["Cart", dot(9.5, 19.4, 1.9) + dot(17, 19.4, 1.9) + "M6.5 6.5h14l-2 8h-10.3z", "M2.8 3.8h2.6l2.5 11h10.6"],
  barcode: ["Barcode", box(3, 4.5, 2.4, 15, 0.5) + box(7, 4.5, 1.4, 15, 0.5) + box(10, 4.5, 3, 15, 0.5) + box(14.7, 4.5, 1.4, 15, 0.5) + box(17.8, 4.5, 3.2, 15, 0.5)],
  bolt: ["Lightning", "M13.8 2L4.8 13.6h5.7L9.3 22l9.9-12.2h-6.3z"],
  rocket: ["Rocket", "M12 1.8c3.4 2.5 5 6 5 10V16H7v-4.2c0-4 1.6-7.5 5-10z" + dot(12, 9.4, 1.9) + "M5.6 11.8L2.8 15.4v4.4l4.4-2.2zM18.4 11.8l2.8 3.6v4.4l-4.4-2.2zM9.4 17.6h5.2L12 22.4z"],
  book: ["Book", "M11.1 6C9.2 4.7 6.3 4 2.6 4v13.8c3.7 0 6.6.7 8.5 2zM12.9 6c1.9-1.3 4.8-2 8.5-2v13.8c-3.7 0-6.6.7-8.5 2z"],
  palette: ["Palette", "M12 2.8a9.2 9.2 0 1 0 0 18.4c1.7 0 2.4-1 2.4-2.2 0-1.5-1-1.8-1-3 0-1.1.8-1.8 2-1.8H17a4.2 4.2 0 0 0 4.2-4.2c0-4.2-4.1-7.2-9.2-7.2z" + dot(7, 12, 1.5) + dot(9.4, 7.6, 1.5) + dot(14.6, 7.2, 1.5)],
  shield: ["Shield", "M12 2l8.4 3v6.3c0 5-3.4 8.7-8.4 10.7-5-2-8.4-5.7-8.4-10.7V5zM8.3 10.8l-1.6 1.6 4.2 4.2 6.7-6.7L16 8.3l-5.1 5.1z"],
  key: ["Key", dot(8, 8, 5.4) + dot(8, 8, 2), "M12 12l8 8M15.8 15.8l3-3"],
  chat: ["Speech bubble", "M6 3.6h12a3.4 3.4 0 0 1 3.4 3.4v7a3.4 3.4 0 0 1-3.4 3.4h-5.8L7 21.8v-4.4H6A3.4 3.4 0 0 1 2.6 14V7A3.4 3.4 0 0 1 6 3.6z" + dot(7.6, 10.5, 1.3) + dot(12, 10.5, 1.3) + dot(16.4, 10.5, 1.3)],
  camera: ["Camera", "M8.5 4h7l1.7 2.8h1.4a2.8 2.8 0 0 1 2.8 2.8v7.6a2.8 2.8 0 0 1-2.8 2.8H5.4a2.8 2.8 0 0 1-2.8-2.8V9.6a2.8 2.8 0 0 1 2.8-2.8h1.4z" + dot(12, 13, 4) + dot(12, 13, 2)],
  music: ["Music", dot(6.8, 17.8, 3.2) + dot(17, 15.8, 3.2) + "M8.3 5.2L20.2 2.6v4L8.3 9.2z", "M9 17.5V6.4M19.2 15.5V4"],
  game: ["Gamepad", "M7.5 6h9a5.8 5.8 0 0 1 5.7 6.9l-.6 3.3a3 3 0 0 1-5.4 1.2L14.9 15.5H9.1l-1.3 1.9a3 3 0 0 1-5.4-1.2l-.6-3.3A5.8 5.8 0 0 1 7.5 6zM7.2 8.4v1.5H5.7v1.7h1.5v1.5h1.7v-1.5h1.5V9.9H8.9V8.4z" + dot(16.4, 10.75, 1.4)],
  pin: ["Map pin", "M12 1.9a7.7 7.7 0 0 1 7.7 7.7c0 5-4.8 9.4-7.7 12.5-2.9-3.1-7.7-7.5-7.7-12.5A7.7 7.7 0 0 1 12 1.9z" + dot(12, 9.6, 2.9)],
  cloud: ["Cloud", "M7.2 19.2a5.1 5.1 0 0 1-.6-10.15 6.2 6.2 0 0 1 11.9 1.45A4.4 4.4 0 0 1 17.8 19.2z"],
  moon: ["Moon", "M20.2 15.2A9.2 9.2 0 1 1 10.2 2.8a7.4 7.4 0 0 0 10 12.4z" + star(17, 7, 3.6)],
  gear: ["Gear", gear(12, 12, 9.8) + dot(12, 12, 3.3)],
  chart: ["Chart", box(3.2, 12, 4.8, 8.6, 1.3) + box(9.6, 3.4, 4.8, 17.2, 1.3) + box(16, 8, 4.8, 12.6, 1.3)],
  puzzle: ["Puzzle", "M3.4 7.6h4.8a3 3 0 1 1 5.6 0H18v4.6a3 3 0 1 1 0 5.6V21.4H3.4z"],
  robot: ["Robot", box(4, 7.4, 16, 13, 3.4) + dot(9, 13, 1.8) + dot(15, 13, 1.8) + box(1, 11.4, 1.8, 5, 0.8) + box(21.2, 11.4, 1.8, 5, 0.8), "M12 3.4v4"],
  bug: ["Bug", dot(12, 14.2, 5, 6.8) + dot(12, 4.8, 3, 2.2), "M6.5 10.5L3.4 8.4M6 15H2.6M7 19l-2.8 2M17.5 10.5l3.1-2.1M18 15h3.4M17 19l2.8 2"],
  flask: ["Flask", "M8.2 2.2h7.6v2.6h-1.4v4.6l5.8 9.2a2.2 2.2 0 0 1-1.9 3.4H5.7a2.2 2.2 0 0 1-1.9-3.4l5.8-9.2V4.8H8.2z" + dot(10, 16.4, 1.5) + dot(14.2, 18.2, 1.2)],
  lock: ["Lock", box(3.8, 10, 16.4, 11.6, 2.8) + dot(12, 15.8, 2), "M7.8 10V7.2a4.2 4.2 0 0 1 8.4 0V10"],
  bell: ["Bell", "M12 1.9a6.8 6.8 0 0 1 6.8 6.8c0 5 2.2 6.5 2.2 8.3H3c0-1.8 2.2-3.3 2.2-8.3A6.8 6.8 0 0 1 12 1.9zM8.8 18.8h6.4a3.2 3.2 0 0 1-6.4 0z"],
  mail: ["Mail", "M4.5 4.2h15a2.2 2.2 0 0 1 2.1 1.7L12 12.2 2.4 5.9a2.2 2.2 0 0 1 2.1-1.7zM2.3 8.3l9.7 6.4 9.7-6.4v8.8a2.7 2.7 0 0 1-2.7 2.7H5a2.7 2.7 0 0 1-2.7-2.7z"],
  calendar: ["Calendar", box(2.8, 4.2, 18.4, 17, 2.8) + box(5.2, 9.6, 13.6, 9.2, 0.8) + box(7.2, 11.6, 3.6, 2.6, 0.5) + box(13.2, 14.6, 3.6, 2.6, 0.5), "M7.5 3.6v1.4M16.5 3.6v1.4"],
  tag: ["Tag", "M3 5a2 2 0 0 1 2-2h7l9 9a2 2 0 0 1 0 2.8l-6.2 6.2a2 2 0 0 1-2.8 0L3 12z" + dot(7.8, 7.8, 1.9)],
  card: ["Bank card", "M5 4.4h14a2.7 2.7 0 0 1 2.7 2.7v1.2H2.3V7.1A2.7 2.7 0 0 1 5 4.4zM2.3 10.8h19.4v6a2.7 2.7 0 0 1-2.7 2.7H5a2.7 2.7 0 0 1-2.7-2.7z" + box(5, 14.6, 5.4, 2, 0.9)],
  store: ["Shop", "M4.5 3h15l2.2 5.8a2.5 2.5 0 0 1-4.9 1 2.5 2.5 0 0 1-4.8 0 2.5 2.5 0 0 1-4.8 0 2.5 2.5 0 0 1-4.9-1zM4 13.4h16v7.6H4z" + box(12.8, 15.2, 4.2, 5.8, 0.4)],
  truck: ["Truck", "M2 5h12v11.2H2zM15.6 8.4h3.3l3.1 4v3.8h-6.4z", dot(6.6, 18, 0.9) + dot(17.6, 18, 0.9)],
  home: ["House", "M12 2.2l10.2 9-1.6 1.8-1-.9V21h-5.2v-5.8H9.6V21H4.4v-8.9l-1 .9-1.6-1.8z"],
  gift: ["Gift", box(2.6, 7.6, 8.6, 4, 1) + box(12.8, 7.6, 8.6, 4, 1) + box(4, 13.2, 7.2, 8, 1.2) + box(12.8, 13.2, 7.2, 8, 1.2) + dot(8.6, 4.8, 2.8, 2) + dot(15.4, 4.8, 2.8, 2)],
  coffee: ["Coffee", "M3.6 8h13.4v8.2a5 5 0 0 1-5 5H8.6a5 5 0 0 1-5-5zM17.8 9.6h.7a3.4 3.4 0 0 1 0 6.8h-.7v-2.2h.7a1.2 1.2 0 0 0 0-2.4h-.7z" + box(6.6, 2.6, 2, 3.6, 1) + box(11.6, 2.6, 2, 3.6, 1)],
  sun: ["Sun", dot(12, 12, 4.8), rays(12, 12, 8.4, 9.8)],
  crown: ["Crown", "M2.2 5.8l5.2 4.4L12 3l4.6 7.2 5.2-4.4-2 11.4H4.2zM4.2 18.8h15.6v2.4H4.2z"],
  gem: ["Gem", "M6.8 3.2h10.4l4.8 6L12 21.6 2 9.2zM8 9.6l4 7.6 4-7.6z"],
  star: ["Star", star(12, 12.6, 10.4)],
  heart: ["Heart", "M12 21C5.2 16.3 2.4 12.8 2.4 9c0-3.1 2.3-5.4 5.2-5.4 1.8 0 3.4.9 4.4 2.5 1-1.6 2.6-2.5 4.4-2.5 2.9 0 5.2 2.3 5.2 5.4 0 3.8-2.8 7.3-9.6 12z"],
  leaf: ["Leaf", "M21 3C9 3 3.6 7.6 3.6 14c0 1.5.3 2.7.8 3.8L2.8 20l1.8 1.4 1.7-2.1c1.2.7 2.6 1.1 4.2 1.1C17.3 20.4 21 14.7 21 3zM8 17l7.5-8.4 1 .9L9 17.8z"],
  flame: ["Flame", "M12.8 1.8c.6 4.3 6.2 6.5 6.2 12.3A7 7 0 0 1 12 21.6a7 7 0 0 1-7-7.2c0-3 1.6-4.9 2.9-6.4.5 1.5 1.3 2.4 2.3 2.8-.2-3.5.4-6.4 2.6-9zM12.2 12.4c-1.7 1.8-2.6 2.9-2.6 4.2a2.5 2.5 0 0 0 5 0c0-1.3-.9-2.6-2.4-4.2z"],
  paw: ["Paw", dot(4.9, 11, 2.3, 2.7) + dot(9.2, 5.9, 2.4, 3) + dot(14.8, 5.9, 2.4, 3) + dot(19.1, 11, 2.3, 2.7) + "M12 11.2c3.2 0 6.4 3.9 6.4 6.7 0 1.9-1.5 2.9-3.2 2.9-1.2 0-2.1-.5-3.2-.5s-2 .5-3.2.5c-1.7 0-3.2-1-3.2-2.9 0-2.8 3.2-6.7 6.4-6.7z"],
  ghost: ["Ghost", "M12 2.2a8 8 0 0 1 8 8v11.6l-2.7-2-2.6 2-2.7-2-2.7 2-2.6-2-2.7 2V10.2a8 8 0 0 1 8-8z" + dot(9.2, 10.4, 1.5, 1.9) + dot(14.8, 10.4, 1.5, 1.9)],
};

// Neighbours in this list look different, so repositories that were added together do, too.
export const tones: Record<string, [name: string, colour: string]> = {
  blue: ["Blue", "#2f7df6"],
  orange: ["Orange", "#f57c1f"],
  green: ["Green", "#27ae60"],
  purple: ["Purple", "#8b5cf6"],
  pink: ["Pink", "#ec4d94"],
  teal: ["Teal", "#12a5a5"],
  yellow: ["Yellow", "#eba70c"],
  red: ["Red", "#e5484d"],
  indigo: ["Indigo", "#4f55d8"],
  graphite: ["Graphite", "#6b7684"],
};

const guesses: [words: RegExp, icon: string][] = [
  [/scan|barcode/, "barcode"],
  [/mobile|phone|android|\bios\b|flutter/, "phone"],
  [/admin|panel|dashboard|portal|cms/, "dashboard"],
  [/land|web|site|www|blog/, "globe"],
  [/api|server|backend|service/, "server"],
  [/data|db|sql/, "database"],
  [/shop|store|cart/, "cart"],
  [/pay|bill|invoice|wallet/, "card"],
  [/deliver|ship|logistic/, "truck"],
  [/mail/, "mail"],
  [/calendar|booking|schedule/, "calendar"],
  [/analytic|report|metric|stat/, "chart"],
  [/\bai\b|bot|agent|gpt/, "robot"],
  [/plugin|extension|addon/, "puzzle"],
  [/lab|experiment|playground|sandbox/, "flask"],
  [/config|setting/, "gear"],
  [/doc|wiki|book/, "book"],
  [/design|theme|ui$/, "palette"],
  [/cli|script|tool|dotfile/, "terminal"],
  [/auth|secur/, "shield"],
  [/chat|message/, "chat"],
  [/game/, "game"],
  [/infra|cloud|deploy|ops/, "cloud"],
  [/lib|sdk|package|core/, "code"],
];

// Without a choice, the logo inside the repository says the most, then its name, then its files.
export function suggested({ id, name }: Pick<Repo, "id" | "name">, found?: Found): AvatarChoice {
  const [picture] = found?.pictures ?? [];
  if (picture) return { picture: picture.file };
  const text = name.toLowerCase();
  const keys = Object.keys(tones);
  const icon = guesses.find(([words]) => words.test(text))?.[1] ?? found?.kind ?? (/app$/.test(text) ? "phone" : "box");
  return { icon, tone: keys[id % keys.length] };
}

export const Tile = memo(function Tile({ icon = "", tone = "", size }: { icon?: string; tone?: string; size: number }) {
  const [, solid, line] = icons[icon] ?? icons.box;
  return (
    <span className="avatar" aria-hidden="true" style={{ "--tone": (tones[tone] ?? tones.blue)[1], "--size": size + "px" }}>
      <svg viewBox="0 0 24 24">
        {solid && <path d={solid} />}
        {line && <path className="line-shape" d={line} />}
      </svg>
    </span>
  );
});

// Pictures stand free as well. Only light or deep ones get a plate, in the theme they would vanish in.
export const Picture = memo(function Picture({ picture, size }: { picture: FoundPicture; size: number }) {
  const look = (picture.full ? " full" : "") + (picture.dark ? " on-dark" : "") + (picture.deep ? " on-light" : "");
  return (
    <span className={"avatar picture" + look} aria-hidden="true" style={{ "--size": size + "px" }}>
      <img src={picture.url} alt="" draggable={false} />
    </span>
  );
});

// Draws one choice. A picture that is gone from the repository makes room for the suggestion.
export function Look({ repo, found, value, size }: { repo: Repo; found?: Found; value?: AvatarChoice | null; size: number }) {
  const pictureOf = (v?: AvatarChoice | null) => !!v?.picture && found?.pictures.find((p) => p.file === v.picture);
  const look = value && (!value.picture || pictureOf(value)) ? value : suggested(repo, found);
  const picture = pictureOf(look);
  return picture ? <Picture picture={picture} size={size} /> : <Tile icon={look.icon} tone={look.tone} size={size} />;
}

// GitHub finds the picture of a person by email, without a sign-in. For people it does not know,
// it sends a pattern that ignores the size asked for, and their initials say more than that.
const FACE = 64;
const faceOf = (email: string) => email && `https://avatars.githubusercontent.com/u/e?email=${encodeURIComponent(email)}&s=${FACE}`;
// Rows come and go while scrolling, so remember who has a picture. Failed ones are tried again.
const faces = new Map<string, boolean>();

// `known` says that the repository is on GitHub, so the emails in it are no news there.
// People get their profile picture, and their initials until it is there. The colour follows the email, so one person keeps it under different names.
export const Person = memo(function Person({ name, email, known }: { name: string; email: string; known: boolean }) {
  const { faces: wanted } = useSettings();
  const url = known && wanted ? faceOf(email) : "";
  const [face, setFace] = useState(() => faces.get(url));
  const loaded = (e: SyntheticEvent<HTMLImageElement>) => {
    faces.set(url, e.currentTarget.naturalWidth <= FACE);
    setFace(faces.get(url));
  };
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? ["?"];
  const ends = words.length > 1 ? [words[0], words.at(-1)!] : words;
  const initials = ends.map((word) => [...word][0]).join("").toUpperCase();
  let sum = 0;
  for (const letter of (email || name).toLowerCase()) sum = (sum * 31 + letter.codePointAt(0)!) >>> 0;
  const all = Object.values(tones);
  return (
    <span className="person" aria-hidden="true" style={{ "--tone": all[sum % all.length][1] }}>
      {!face && initials}
      {url && face !== false && <img src={url} alt="" draggable={false} hidden={!face} onLoad={loaded} />}
    </span>
  );
});

export default function Avatar({ repo, size = 20 }: { repo: Repo; size?: number }) {
  const found = useFound(repo.path);
  return <Look repo={repo} found={found} value={useSettings().avatars[repo.id]} size={size} />;
}
