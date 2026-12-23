import { type ReactNode, useEffect, useRef, useState } from "react";
import { NoMatch } from "../ui/Empty";
import Avatar from "../ui/Avatar";
import { Finder, Option } from "../ui/Finder";
import { flat, showKey } from "../app/commands";
import { branchOf } from "../data/repo";
import { Frame, Title } from "./Dialog";
import type { Branch, ViewProps } from "../types";

interface Entry {
  key: string;
  name: string;
  note: string;
  icon?: ReactNode;
  keys?: string | null;
  /** More words that find it. */
  also?: string;
  /** In the open project. */
  near?: boolean;
  /** What is open already. */
  here?: boolean;
  run: () => unknown;
}

const LIMIT = 40;

// Every typed word has to start a word of the name or appear in it. Zero means no match.
export function score(name: string, words: string[]) {
  const text = name.toLowerCase();
  let total = 1;
  for (const word of words) {
    const at = text.indexOf(word);
    if (at < 0) return 0;
    total += at === 0 ? 4 : text.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(word)) ? 2 : 0.5;
  }
  // Of two equal matches the shorter name is meant more often.
  return total - text.length / 1000;
}

// Everything Merge Deck can do, open or switch to, found by typing.
export default function Palette({ client, act, close, commands, manage }: Pick<ViewProps, "client" | "act" | "close" | "commands" | "manage">) {
  const { repo, group, repos, projects } = manage;
  const [query, setQuery] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  useEffect(() => {
    let active = true;
    client.git("branches", { id: repo.id }).then((found) => active && setBranches(found.list), () => {});
    return () => {
      active = false;
    };
  }, []);

  // The choice runs once the palette is gone, so it cannot take the focus back from what opens next.
  const chosen = useRef<(() => unknown) | null>(null);
  useEffect(() => () => void (chosen.current && setTimeout(chosen.current)), []);
  const choose = (run: () => unknown) => () => {
    chosen.current = run;
    close();
  };

  const switchTo = (branch: Branch) => act.switchFromMenu([repo.id], branch.name, { base: branch.remote ?? null });
  const local = new Set(branches.filter((b) => !b.remote).map((b) => b.name));
  const actions: Entry[] = commands.flatMap((menu) =>
    flat([menu])
      .filter((item) => !item.off && item.id !== "palette")
      .map((item) => ({
        key: "do:" + item.id,
        name: item.text.replace("…", ""),
        note: menu.text,
        keys: item.key && showKey(item.key),
        also: item.also,
        run: () => manage.run(item.id),
      })),
  );
  const places: Entry[] = [
    ...repos.map((r) => ({
      key: "repo:" + r.id,
      name: r.name,
      note: branchOf(r) === "…" ? "Repository" : branchOf(r),
      icon: <Avatar repo={r} />,
      near: group.includes(r),
      here: r === repo,
      run: () => manage.openRepo(r.id),
    })),
    ...projects.map((p) => ({
      key: "project:" + p.id,
      name: p.name,
      note: "Project",
      here: p === manage.project,
      run: () => manage.open(p.id),
    })),
  ];
  const switches: Entry[] = branches
    .filter((b) => (b.remote ? !local.has(b.name) : b.name !== repo.status?.branch))
    .map((b) => ({ key: `branch:${b.remote ?? ""}/${b.name}`, name: b.name, note: "Switch " + repo.name, run: () => switchTo(b) }));

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length
    ? [...actions, ...places, ...switches]
        .map((item) => ({ item, rank: score(item.also ? `${item.name} ${item.also}` : item.name, words) }))
        .filter(({ rank }) => rank > 0)
        .sort((a, b) => b.rank - a.rank)
        .map(({ item }) => item)
        .slice(0, LIMIT)
    : [...places.filter((p) => p.near && !p.here), ...actions];
  return (
    <Frame close={close} look="palette" finalFocus={() => !chosen.current}>
      <Title className="hidden-label">Find an action, repository or branch</Title>
      <Finder label="Find an action, repository or branch" query={query} setQuery={setQuery}>
        {shown.map((item) => (
          <Option key={item.key} icon={item.icon} name={item.name} note={item.note} onClick={choose(item.run)}>
            {item.keys && <kbd>{item.keys}</kbd>}
          </Option>
        ))}
        {!shown.length && <NoMatch text={query} />}
      </Finder>
    </Frame>
  );
}
