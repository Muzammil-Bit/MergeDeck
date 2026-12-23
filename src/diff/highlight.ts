// A small tokenizer for diffs. It colours one line at a time and only the ones on screen.
/** Start, end and class of a coloured part. */
export type Token = [start: number, end: number, kind: string];
/** The colours of a row, and how its old and its new side continue below. */
export interface Coloured {
  tokens: Token[];
  old: string;
  now: string;
}

interface Comment {
  line?: string;
  also?: string;
  // Both or none
  open?: string;
  close?: string;
}
export interface Rules {
  keywords: Set<string>;
  comment: Comment;
  quotes: string;
  /** A quote that can span lines. */
  block?: string;
  triple?: boolean;
  keys?: boolean;
  anyCase?: boolean;
  css?: boolean;
  markup?: boolean;
  markdown?: boolean;
}

const words = (text: string) => new Set(text.split(" "));

const js = words(
  "abstract any as async await break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let namespace new null of override package private protected public readonly return satisfies set static super switch this throw true try type typeof undefined unique var void while with yield",
);
const c = words(
  "alignas auto bool break case catch char class const constexpr continue default delete do double else enum explicit export extern false final float for friend goto if inline int long mutable namespace new noexcept nullptr operator override private protected public register return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while define include ifdef ifndef endif pragma NULL id self nil BOOL YES NO interface implementation end property",
);
const java = words(
  "abstract as assert base bool boolean break by byte case catch char checked class companion const constructor continue data decimal default delegate do double else enum event explicit extends extern false final finally fixed float for foreach fun get goto if implements implicit import in init inner instanceof int interface internal is lateinit lazy let lock long match namespace native new null object open operator out override package params partial private protected public readonly record ref required return sealed set short sizeof stackalloc static strictfp string struct super suspend switch synchronized this throw throws trait transient true try type typealias typeof uint ulong using val var virtual void volatile when where while with yield async await def dynamic late mixin factory covariant external library part show hide on nil",
);
const rust = words(
  "as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while bool char f32 f64 i8 i16 i32 i64 i128 isize str u8 u16 u32 u64 u128 usize",
);
const go = words(
  "break case chan const continue default defer else fallthrough false for func go goto if import interface iota map nil package range return select struct switch true type var bool byte error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 any",
);
const swift = words(
  "actor any as associatedtype async await break case catch class continue convenience default defer deinit do dynamic else enum extension fallthrough false fileprivate final for func get guard if import in indirect infix init inout internal is lazy let mutating nil nonisolated open operator optional override postfix prefix private protocol public repeat required rethrows return self Self set some static struct subscript super switch throw throws true try typealias unowned var weak where while",
);
const python = words(
  "and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield",
);
const ruby = words(
  "alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_accessor attr_reader puts end local function repeat",
);
const shell = words(
  "alias break case continue do done echo elif else esac eval exec exit export false fi for function if in local read readonly return select set shift source test then trap true unset until while FROM RUN CMD COPY ADD ENV ARG WORKDIR EXPOSE ENTRYPOINT USER VOLUME LABEL ifeq ifneq endif include",
);
const sql = words(
  "add all alter and as asc begin between by cascade case check column commit constraint create cross database default delete desc distinct drop else end exists false foreign from full function group having if in index inner insert int integer into is join key left like limit not null on or order outer primary procedure references replace returning returns right rollback select set table text then timestamp transaction trigger true union unique update values varchar view when where with",
);
const php = words(
  "abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enum extends false final finally fn for foreach function global if implements include instanceof insteadof interface isset list match namespace new null or parent print private protected public readonly require require_once return self static string switch this throw trait true try unset use var void while xor yield",
);
const none = new Set<string>();

const slash = { line: "//", open: "/*", close: "*/" };
const hash = { line: "#" };
const lang = (keywords: Set<string>, comment: Comment, quotes: string, more?: Partial<Rules>): Rules => ({ keywords, comment, quotes, ...more });

const languages: [names: string, rules: Rules][] = [
  ["js jsx ts tsx mjs cjs mts cts vue svelte astro", lang(js, slash, "\"'`", { block: "`" })],
  ["c h cc cpp cxx hpp hh m mm ino glsl metal hlsl", lang(c, slash, "\"'")],
  ["java kt kts cs dart scala groovy gradle", lang(java, slash, "\"'")],
  ["rs", lang(rust, slash, '"')],
  ["go", lang(go, slash, "\"'`", { block: "`" })],
  ["swift", lang(swift, slash, '"')],
  ["proto json5 jsonc", lang(js, slash, "\"'")],
  ["php", lang(php, { ...slash, also: "#" }, "\"'")],
  ["json webmanifest", lang(words("true false null"), {}, '"', { keys: true })],
  ["py pyi pyx bzl", lang(python, hash, "\"'", { triple: true })],
  ["rb rake gemspec podfile gemfile rakefile", lang(ruby, hash, "\"'")],
  ["lua", lang(ruby, { line: "--", open: "--[[", close: "]]" }, "\"'")],
  ["sh bash zsh fish dockerfile makefile mk", lang(shell, hash, "\"'")],
  ["yml yaml toml ini cfg conf properties env editorconfig gitconfig", lang(words("true false null yes no on off"), hash, "\"'", { keys: true })],
  ["sql", lang(sql, { line: "--", open: "/*", close: "*/" }, "'\"", { anyCase: true })],
  ["css", lang(none, { open: "/*", close: "*/" }, "\"'", { css: true })],
  ["scss less sass", lang(none, slash, "\"'", { css: true })],
  ["html htm xml svg xaml plist csproj cshtml razor", lang(none, { open: "<!--", close: "-->" }, "\"'", { markup: true })],
  ["md mdx markdown", { markdown: true, keywords: none, comment: {}, quotes: "" }],
  ["ex exs elm hs r jl pl pm tf hcl nix", lang(ruby, hash, '"')],
];
const byName = new Map(
  languages.flatMap(([names, rules]) => names.split(" ").map((name): [string, Rules] => [name, rules])),
);

export function languageOf(path: string) {
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  return byName.get(name.slice(name.lastIndexOf(".") + 1)) ?? byName.get(name) ?? null;
}

const LONG = 1500;
const letter = /[\p{L}_$@]/u;
const word = /[\p{L}\p{N}_$@]+(?:-[\p{L}\p{N}_]+)*/uy;
const plainWord = /[\p{L}\p{N}_$@]+/uy;
const number = /0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?\w*/y;

// Answers with [start, end, class] for the coloured parts, and what continues on the next line:
// an empty string, or the text that ends the open comment or string.
export function tokenize(text: string, rules: Rules | null, state = ""): { tokens: Token[]; state: string } {
  const tokens: Token[] = [];
  if (!rules || text.length > LONG) return { tokens, state: "" };
  const { keywords, comment, quotes } = rules;
  let at = 0;
  if (rules.markdown) {
    if (/^\s*```/.test(text)) return { tokens: [[0, text.length, "s"]], state: state ? "" : "```" };
    if (state) return { tokens: [[0, text.length, "s"]], state };
    if (/^#{1,6} /.test(text)) return { tokens: [[0, text.length, "k"]], state };
    for (const m of text.matchAll(/`[^`]+`|\[[^\]]*\]\([^)]*\)/g))
      tokens.push([m.index, m.index + m[0].length, m[0][0] === "`" ? "s" : "f"]);
    return { tokens, state };
  }
  const kindOf = (end: string) => (end === comment.close ? "c" : "s");
  if (state) {
    const end = text.indexOf(state);
    if (end < 0) return { tokens: [[0, text.length, kindOf(state)]], state };
    at = end + state.length;
    tokens.push([0, at, kindOf(state)]);
  }
  while (at < text.length) {
    const c = text[at];
    if (c === " " || c === "\t") {
      at++;
      continue;
    }
    if (comment.open && text.startsWith(comment.open, at)) {
      const close = comment.close!;
      const end = text.indexOf(close, at + comment.open.length);
      const to = end < 0 ? text.length : end + close.length;
      tokens.push([at, to, "c"]);
      if (end < 0) return { tokens, state: close };
      at = to;
      continue;
    }
    if (
      (comment.line && text.startsWith(comment.line, at)) ||
      (comment.also && text.startsWith(comment.also, at))
    ) {
      // A "#" inside of a word, such as in a web address, starts no comment.
      if (comment.line !== "#" || !at || /[\s;({]/.test(text[at - 1])) {
        tokens.push([at, text.length, "c"]);
        break;
      }
    }
    if (quotes.includes(c)) {
      const triple = rules.triple && text.startsWith(c.repeat(3), at);
      const close = triple ? c.repeat(3) : c;
      let end = at + close.length;
      while (end < text.length && !text.startsWith(close, end)) end += text[end] === "\\" ? 2 : 1;
      if (end >= text.length) {
        if (triple || rules.block === c) {
          tokens.push([at, text.length, "s"]);
          return { tokens, state: close };
        }
        // An apostrophe in plain text is no string.
        if (c === "'") {
          at++;
          continue;
        }
        end = text.length;
      }
      const to = Math.min(text.length, end + close.length);
      const key = rules.keys && /^\s*:/.test(text.slice(to, to + 8));
      tokens.push([at, to, key ? "f" : "s"]);
      at = to;
      continue;
    }
    if (rules.markup) {
      const tag = /<\/?[\w:.-]+|\/?>/y;
      tag.lastIndex = at;
      const m = tag.exec(text);
      if (m) {
        tokens.push([at, (at += m[0].length), "k"]);
        continue;
      }
    }
    if (letter.test(c)) {
      const shape = rules.css || rules.keys || rules.markup ? word : plainWord;
      shape.lastIndex = at;
      const found = shape.exec(text)?.[0] ?? c;
      const end = at + found.length;
      let kind: string | null = null;
      if (keywords.has(rules.anyCase ? found.toLowerCase() : found)) kind = "k";
      else if (rules.keys && /^\s*[:=]/.test(text.slice(end, end + 8))) kind = "f";
      else if (rules.css && (c === "@" || c === "$")) kind = "k";
      else if (rules.css && /^\s*:/.test(text.slice(end, end + 4))) kind = "f";
      else if (rules.markup && text[end] === "=") kind = "f";
      else if (text[end] === "(") kind = "f";
      else if (!rules.css && !rules.keys && !rules.markup && /^[A-Z].*[a-z]/.test(found)) kind = "t";
      if (kind) tokens.push([at, end, kind]);
      at = end;
      continue;
    }
    if (c >= "0" && c <= "9") {
      number.lastIndex = at;
      const end = at + number.exec(text)![0].length;
      tokens.push([at, end, "n"]);
      at = end;
      continue;
    }
    at++;
  }
  return { tokens, state: "" };
}

// Cut a line where any token or mark starts or ends. Marks add their class to the token's.
export function pieces(text: string, tokens: Token[], marks: Token[]): [text: string, kind: string][] {
  if (!tokens.length && !marks.length) return [[text, ""]];
  const cuts = new Set([0, text.length]);
  for (const [from, to] of tokens) cuts.add(from).add(to);
  for (const [from, to] of marks) cuts.add(from).add(Math.min(to, text.length));
  const edges = [...cuts].sort((a, b) => a - b);
  const result: [string, string][] = [];
  let token = 0;
  for (let i = 0; i + 1 < edges.length; i++) {
    const from = edges[i];
    while (token < tokens.length && tokens[token][1] <= from) token++;
    let kind = tokens[token] && tokens[token][0] <= from ? tokens[token][2] : "";
    for (const [start, end, mark] of marks)
      if (start <= from && from < end) kind += " " + mark;
    result.push([text.slice(from, edges[i + 1]), kind]);
  }
  return result;
}
