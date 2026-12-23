import { type ReactNode, type SVGProps, useId } from "react";

// Every picture is made of the same few parts: branches, commits, paper and folders.
// All colours come from the theme.
const glyphs = {
  check: "M-5.5 .5 -1.8 4.2 5.5 -3.6",
  up: "M0 5.5V-5M-4.6 -.6 0 -5.2 4.6 -.6",
  down: "M0 -5.5V5M-4.6 .6 0 5.2 4.6 .6",
  plus: "M0 -5.2V5.2M-5.2 0H5.2",
  alert: "M0 -5.6V.8M0 5.2V5.3",
  equal: "M-4.6 -2.4H4.6M-4.6 2.6H4.6",
  more: "M-5 0H-4.9M0 0H.1M5 0H5.1",
};
type Tone = "blue" | "purple" | "green" | "red" | "amber";
type Glyph = keyof typeof glyphs;
type Coordinate = number | string;
const Rail = ({ d, tone }: { d: string; tone: Tone }) => <path className="rail" d={d} style={{ stroke: `var(--art-${tone})` }} />;
const Stop = ({ x, y, tone = "blue" }: { x: Coordinate; y: Coordinate; tone?: Tone }) => <circle className="stop" cx={x} cy={y} r="5" style={{ stroke: `var(--art-${tone})` }} />;
function Badge({ x, y, tone, glyph, r = 15 }: { x: Coordinate; y: Coordinate; tone: Tone; glyph: Glyph; r?: number }) {
  const id = useId();
  return (
    <g transform={`translate(${x} ${y})`}>
      <linearGradient id={id} x1="0" y1="0" x2=".25" y2="1">
        <stop offset="0" style={{ stopColor: `color-mix(in oklab, var(--art-${tone}) 74%, #fff)` }} />
        <stop offset=".5" style={{ stopColor: `var(--art-${tone})` }} />
        <stop offset="1" style={{ stopColor: `color-mix(in oklab, var(--art-${tone}) 80%, #000)` }} />
      </linearGradient>
      <circle className="rim" r={r + 4} />
      <circle r={r} fill={`url(#${id})`} />
      <path className="glyph" d={glyphs[glyph]} transform={`scale(${r / 13})`} />
    </g>
  );
}
const Sheet = ({ x, y, w = 62, h = 76, children, ...rest }: { x: Coordinate; y: Coordinate; w?: number; h?: number } & Omit<SVGProps<SVGGElement>, "x" | "y">) => (
  <g transform={`translate(${x} ${y})`} {...rest}>
    <path className="paper" d={`M7 0H${w - 16}L${w} 16V${h - 7}a7 7 0 0 1 -7 7H7a7 7 0 0 1 -7 -7V7a7 7 0 0 1 7 -7Z`} />
    <path className="fold" d={`M${w - 16} 0V10a6 6 0 0 0 6 6H${w}Z`} />
    {children}
  </g>
);
const Bars = ({ rows, x = 12, y = 28, gap = 12, dots }: { rows: number[]; x?: number; y?: number; gap?: number; dots?: boolean }) =>
  rows.map((w, i) => <path key={i} className={"bar" + (dots ? " dots" : "")} d={`M${x} ${y + i * gap}h${w}`} />);
const Folder = ({ children }: { children: ReactNode }) => (
  <>
    <path className="fold" d="M52 34a8 8 0 0 1 8 -8h24a8 8 0 0 1 6.4 3.2l5 6.8H140a8 8 0 0 1 8 8v44H52Z" />
    <rect className="paper" x="46" y="46" width="108" height="56" rx="8" />
    {children}
  </>
);

const branch = "M50 78C64 78 62 42 80 42H102C120 42 118 78 132 78";
const flow = (tone: Tone, glyph: Glyph) => (
  <g transform="translate(0 14)">
    <Rail d={branch} tone="purple" />
    <Rail d="M20 78H164" tone="blue" />
    <Stop x="50" y="78" />
    <Stop x="91" y="42" tone="purple" />
    <Stop x="91" y="78" />
    <Badge x="158" y="78" tone={tone} glyph={glyph} />
  </g>
);
const pictures = {
  clean: () => flow("green", "check"),
  push: () => flow("blue", "up"),
  pull: () => flow("blue", "down"),
  first: () => (
    <g transform="translate(0 14)">
      <path className="rail ghost" d="M62 78H108C126 78 122 42 140 42H182M108 78H182" />
      <circle className="stop ghost" cx="108" cy="78" r="5" />
      <circle className="stop ghost" cx="148" cy="42" r="5" />
      <circle className="stop ghost" cx="156" cy="78" r="5" />
      <Rail d="M18 78H46" tone="blue" />
      <Badge x="50" y="78" tone="blue" glyph="plus" />
    </g>
  ),
  even: () => (
    <g transform="translate(0 14)">
      <Rail d="M20 42H100" tone="purple" />
      <Rail d="M20 78H100" tone="blue" />
      <Rail d="M100 42C130 42 126 60 156 60" tone="purple" />
      <Rail d="M100 78C130 78 126 60 156 60" tone="blue" />
      {[46, 82].map((x) => (
        <g key={x}>
          <Stop x={x} y="42" tone="purple" />
          <Stop x={x} y="78" />
        </g>
      ))}
      <Badge x="156" y="60" tone="green" glyph="equal" />
    </g>
  ),
  find: () => (
    <>
      <rect className="paper" x="44" y="22" width="102" height="76" rx="8" />
      {[40, 60, 80].map((y, i) => (
        <g key={y}>
          <circle className="mark" cx="59" cy={y} r="4" />
          <path className="bar" d={`M71 ${y}h${[58, 40, 50][i]}`} />
        </g>
      ))}
      <path className="handle" d="M147 91 162 106" />
      <circle className="lens" cx="132" cy="76" r="20" />
      <path className="shine" d="M121 72a12 12 0 0 1 8 -8" />
    </>
  ),
  stash: () => (
    <>
      <path className="fold" d="M58 62 70 46H130L142 62V72H58Z" />
      <rect className="ghost sheet" x="76" y="12" width="48" height="40" rx="6" />
      <path className="bar" d="M86 25h28M86 37h18" />
      <path className="paper" d="M50 62H80a5 5 0 0 1 5 5 5 5 0 0 0 5 5H110a5 5 0 0 0 5 -5 5 5 0 0 1 5 -5H150V94a8 8 0 0 1 -8 8H58a8 8 0 0 1 -8 -8Z" />
    </>
  ),
  lost: () => (
    <>
      <Folder>
        <path className="bar" d="M62 64h34M62 78h20" />
      </Folder>
      <Badge x="148" y="94" tone="red" glyph="alert" />
    </>
  ),
  nested: () => (
    <Folder>
      <Rail d="M80 88C92 88 88 66 100 66H122" tone="purple" />
      <Rail d="M66 88H134" tone="blue" />
      <Stop x="80" y="88" />
      <Stop x="122" y="66" tone="purple" />
      <Stop x="122" y="88" />
    </Folder>
  ),
  blank: () => (
    <>
      <Sheet x="84" y="16" transform="translate(88 14) rotate(8)" />
      <Sheet x="66" y="24">
        <path className="bar ghost" d="M12 32h38M12 45h38M12 58h22" />
      </Sheet>
    </>
  ),
  spaces: () => (
    <Sheet x="69" y="20">
      <Bars rows={[38, 24, 34, 16]} dots />
    </Sheet>
  ),
  binary: () => (
    <Sheet x="69" y="20">
      {["1011", "0110", "1101"].map((row, y) =>
        [...row].map((on, x) => (
          <rect key={`${x}${y}`} className={on === "1" ? "bit" : "mark"} x={11 + x * 11} y={27 + y * 13} width="7" height="8" rx="2" />
        )),
      )}
    </Sheet>
  ),
  large: () => (
    <>
      <Sheet x="90" y="10" />
      <Sheet x="78" y="18" />
      <Sheet x="66" y="26">
        <Bars rows={[38, 26, 34]} />
      </Sheet>
      <Badge x="134" y="94" tone="amber" glyph="more" />
    </>
  ),
};

// Three repositories that end up in the same place.
const tiles: [y: number, tone: Tone, d: string][] = [
  [28, "blue", "M80 28H124C158 28 150 76 184 76"],
  [76, "purple", "M80 76H184"],
  [124, "green", "M80 124H124C158 124 150 76 184 76"],
];
function Tile({ y, tone }: { y: number; tone: Tone }) {
  const id = useId();
  return (
    <g transform={`translate(58 ${y})`}>
      <linearGradient id={id} x1="0" y1="0" x2=".25" y2="1">
        <stop offset="0" style={{ stopColor: `color-mix(in oklab, var(--art-${tone}) 72%, #fff)` }} />
        <stop offset=".5" style={{ stopColor: `var(--art-${tone})` }} />
        <stop offset="1" style={{ stopColor: `color-mix(in oklab, var(--art-${tone}) 76%, #000)` }} />
      </linearGradient>
      <rect className="rim" x="-22" y="-22" width="44" height="44" rx="13" />
      <rect x="-18" y="-18" width="36" height="36" rx="10" fill={`url(#${id})`} />
      <path className="glyph" d="M-6 -3 -10 0 -6 3M6 -3 10 0 6 3M2 -6 -2 6" />
    </g>
  );
}
export const Hero = () => (
  <svg className="art hero" viewBox="0 0 300 152" aria-hidden="true">
    {tiles.map(([y, tone, d]) => (
      <Rail key={y} d={d} tone={tone} />
    ))}
    <Rail d="M184 76H252" tone="blue" />
    {tiles.map(([y, tone]) => (
      <g key={y}>
        <Tile y={y} tone={tone} />
        <Stop x="114" y={y} tone={tone} />
      </g>
    ))}
    <Stop x="196" y="76" />
    <Badge x="252" y="76" tone="blue" glyph="check" r={20} />
  </svg>
);

export type ArtName = keyof typeof pictures;
export const Art = ({ name }: { name: ArtName }) => (
  <svg className="art" viewBox="0 0 200 120" aria-hidden="true">
    {pictures[name]()}
  </svg>
);

/** What a pane says when it has nothing to show, and what to do next. */
export default function Empty({ art, title, children, actions }: { art: ArtName; title: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty card">
      <div>
        <Art name={art} />
        <h2>{title}</h2>
        {children && <p>{children}</p>}
        {actions && <div className="buttons">{actions}</div>}
      </div>
    </div>
  );
}

/** The same for a list that opens for a moment. */
export const NoMatch = ({ text }: { text: string }) => (
  <div className="no-match">
    <Art name="find" />
    <p>{text.trim() ? `Nothing matches “${text.trim()}”` : "Nothing here yet"}</p>
  </div>
);
