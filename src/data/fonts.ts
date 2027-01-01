import { mac } from "./platform";

/** What `--mono` in app.css comes down to. */
export const standardFont = mac ? "Standard (SF Mono)" : "Standard";

// The code fonts that come with macOS, Windows or Linux, and the ones people often install.
const known = [
  "Menlo",
  "Monaco",
  "Andale Mono",
  "PT Mono",
  "Courier New",
  "Cascadia Code",
  "Cascadia Mono",
  "Consolas",
  "Lucida Console",
  "DejaVu Sans Mono",
  "Liberation Mono",
  "Noto Sans Mono",
  "Ubuntu Mono",
  "Fira Code",
  "Fira Mono",
  "Geist Mono",
  "Hack",
  "IBM Plex Mono",
  "Inconsolata",
  "Iosevka",
  "JetBrains Mono",
  "Monaspace Argon",
  "Monaspace Krypton",
  "Monaspace Neon",
  "Monaspace Radon",
  "Monaspace Xenon",
  "Roboto Mono",
  "Source Code Pro",
  "Space Mono",
  "Victor Mono",
];

// Measures text on the page, since a canvas on macOS does not see the fonts people installed themselves.
function widthIn(family: string) {
  const sample = document.createElement("span");
  sample.style.cssText = "position: fixed; visibility: hidden; white-space: nowrap; font-size: 72px";
  sample.style.fontFamily = family;
  sample.textContent = "iiiiillllWWWmmm";
  document.body.append(sample);
  const width = sample.offsetWidth;
  sample.remove();
  return width;
}

/** What `findFonts` found the last time. */
export let foundFonts: string[] = [];

/** Looks for the known fonts one at a time, because the first look at a large family takes a few frames. */
export async function findFonts() {
  const found: string[] = [];
  for (const font of known) {
    await new Promise((done) => setTimeout(done));
    // A missing font is drawn in the fallback, and so is exactly as wide.
    if (widthIn(`"${font}", serif`) !== widthIn("serif")) found.push(font);
  }
  return (foundFonts = found);
}

/** The name as CSS takes it. */
export const fontFamily = (font: string) => {
  const name = font.replace(/["\\;{}]/g, "").trim();
  return name && `"${name}"`;
};
