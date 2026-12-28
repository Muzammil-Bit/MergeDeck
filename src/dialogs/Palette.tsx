import { type ReactNode, useEffect, useRef, useState } from "react";
import { FolderGit2, GitBranch, type LucideIcon } from "lucide-react";
import { NoMatch } from "../ui/Empty";
import Avatar from "../ui/Avatar";
import { Finder, Option } from "../ui/Finder";
import { flat, showKey } from "../app/commands";
import { icons } from "../app/icons";
import { branchOf } from "../data/repo";
import { useBranches } from "../data/branches";
import { Frame, Title } from "./Dialog";
import { settingEntries } from "./Settings";
import type { Branch, ViewProps } from "../types";

interface Entry {
  key: string;
  name: string;
  /** Only what the name leaves open. */
  note?: string;
  icon?: ReactNode;
  keys?: string | null;
  /** More words that find it. */
  also?: string;
  /** Words that only find it from their start, because there are many. */
  about?: string;
  /** In the open project. */
  near?: boolean;
  /** What is open already. */
  here?: boolean;
  /** How much lower it ranks than an equal match. */
  behind?: number;
  run: () => unknown;
}

const LIMIT = 40;

// Without an icon the place stays empty, so the names still line up.
const draw = (Icon?: LucideIcon) => Icon && <Icon />;

// Every typed word has to start a word of the name or appear in it. Zero means no match.
export function score(name: string, words: string[], about = "") {
  const text = name.toLowerCase();
  const starts = (text: string, word: string) => text.split(/[^\p{L}\p{N}]+/u).some((part) => part.startsWith(word));
  let total = 1;
  for (const word of words) {
    const at = text.indexOf(word);
    if (at < 0 && !(word.length > 2 && starts(about.toLowerCase(), word))) return 0;
    total += at === 0 ? 4 : starts(text, word) ? 2 : 0.5;
  }
  // Of two equal matches the shorter name is meant more often.
  return total - text.length / 1000;
}

// Everything Merge Deck can do, open or switch to, found by typing.
export default function Palette({ client, act, close, commands, manage }: Pick<ViewProps, "client" | "act" | "close" | "commands" | "manage">) {
  const { repo, group, repos, projects } = manage;
  const [query, setQuery] = useState("");
  // Known already most of the time, because the branch menu reads them, too.
  const branches = useBranches(client, [repo])?.get(repo.id)?.list ?? [];

  // The choice runs once the palette is gone, so it cannot take the focus back from what opens next.
  const chosen = useRef<(() => unknown) | null>(null);
  useEffect(() => () => void (chosen.current && setTimeout(chosen.current)), []);
  const choose = (run: () => unknown) => () => {
    chosen.current = run;
    close();
  };

  const switchTo = (branch: Branch) => act.switchFromMenu([repo.id], branch.name, { base: branch.remote ?? null });
  const local = new Set(branches.filter((b) => !b.remote).map((b) => b.name));
  const actions: Entry[] = flat(commands)
    .filter((item) => !item.off && item.id !== "palette")
    .map((item) => ({
      key: "do:" + item.id,
      name: (item.full ?? item.text).replace("…", ""),
      icon: draw(icons[item.id]),
      keys: item.key && showKey(item.key),
      also: item.also,
      run: () => manage.run(item.id),
    }));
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
      icon: <FolderGit2 />,
      here: p === manage.project,
      run: () => manage.open(p.id),
    })),
  ];
  const switches: Entry[] = branches
    .filter((b) => (b.remote ? !local.has(b.name) : b.name !== repo.status?.branch))
    .map((b) => ({ key: `branch:${b.remote ?? ""}/${b.name}`, name: b.name, note: "Switch " + repo.name, icon: <GitBranch />, run: () => switchTo(b) }));

  // Doing something comes before setting it up. A setting that is an action as well is only listed as the action.
  const settings: Entry[] = settingEntries
    .filter(({ label }) => !actions.some((action) => action.name.toLowerCase() === label.toLowerCase()))
    .map(({ name, label, page, icon, also }) => ({
      key: "setting:" + name,
      name: label,
      note: page,
      icon: draw(icon),
      about: also,
      behind: 2.5,
      run: () => act.openView("settings", { setting: name }),
    }));

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length
    ? [...actions, ...places, ...switches, ...settings]
        .map((item) => ({ item, rank: score(item.also ? `${item.name} ${item.also}` : item.name, words, item.about) }))
        .filter(({ rank }) => rank > 0)
        .sort((a, b) => b.rank - (b.item.behind ?? 0) - (a.rank - (a.item.behind ?? 0)))
        .map(({ item }) => item)
        .slice(0, LIMIT)
    : [...places.filter((p) => p.near && !p.here), ...actions];
  return (
    <Frame close={close} look="palette" finalFocus={() => !chosen.current}>
      <Title className="hidden-label">Find an action, setting, repository or branch</Title>
      <Finder label="Find an action, setting, repository or branch" query={query} setQuery={setQuery}>
        {shown.map((item) => (
          <Option key={item.key} icon={<span className="row-icon">{item.icon}</span>} name={item.name} note={item.note} onClick={choose(item.run)}>
            {item.keys && <kbd>{item.keys}</kbd>}
          </Option>
        ))}
        {!shown.length && <NoMatch text={query} />}
      </Finder>
    </Frame>
  );
}
