import { type KeyboardEvent, useContext, useEffect, useRef, useState } from "react";
import { ArrowUp, ChevronRight, CloudDownload, Folder, FolderGit2 } from "lucide-react";
import { Finder, Option } from "../ui/Finder";
import { NoMatch } from "../ui/Empty";
import { Presence } from "../ui/presence";
import { guessName, homely, nameOf, parentOf, problem } from "../data/repo";
import { Frame, Title } from "./Dialog";
import { Clone, Create } from "./views";
import type { Folders } from "../data/api";
import type { Manage, ViewArgs, ViewProps } from "../types";

const LIMIT = 200;
const mac = navigator.platform.startsWith("Mac");
const isAddress = (text: string) => /^(https?|ssh|git|file):|^[\w.-]+@[\w.-]+:/.test(text);

/** What is in the folder that was typed. */
type Found = { dir: string } & ({ list: Folders } | { error: string });
type Follow = { name: "clone"; props: ViewArgs["clone"] } | { name: "create"; props: ViewArgs["create"] };

// Finds a repository on this computer by typing or walking through folders. An address clones it instead.
export default function Add({
  client,
  close,
  added,
  manage,
  pick,
}: Pick<ViewProps, "client" | "close" | "added"> & { manage?: Pick<Manage, "repo" | "repos"> } & ViewArgs["add"]) {
  // Repositories mostly lie next to each other.
  const [query, setQuery] = useState(() => (manage ? homely(parentOf(manage.repo.path) + "/") : "~/"));
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [follow, setFollow] = useState<Follow | null>(null);
  const presence = useContext(Presence);
  const box = useRef<HTMLDivElement>(null);

  const text = query.trim();
  const address = isAddress(text);
  const cut = Math.max(query.lastIndexOf("/"), query.lastIndexOf("\\")) + 1;
  const dir = text === "~" ? "~/" : query.slice(0, cut) || "~/";
  const typed = text === "~" ? "" : query.slice(cut).trim().toLowerCase();

  useEffect(() => {
    if (address) return;
    let active = true;
    client.git("folders", { typed: dir }).then(
      (list) => active && setFound({ dir, list }),
      (e) => active && setFound({ dir, error: problem(e).text }),
    );
    return () => {
      active = false;
    };
  }, [dir, address]);
  // The path goes on where it ends.
  useEffect(() => {
    const input = box.current?.querySelector("input");
    input?.setSelectionRange(input.value.length, input.value.length);
  }, []);

  if (follow) {
    const { name, props } = follow;
    return (
      <Presence value={{ ...presence, swap: true }}>
        {name === "clone" ? <Clone {...{ client, close, added }} {...props} /> : <Create {...{ client, close, added }} {...props} />}
      </Presence>
    );
  }

  // The last folder stays on screen until the next one is read. Until then its rows do nothing.
  const ready = found?.dir === dir;
  const list = found && "list" in found ? found.list : null;
  const rank = (name: string) => (name === typed ? 0 : name.startsWith(typed) ? 1 : 2);
  const matches = (list?.folders ?? [])
    .map((folder) => ({ ...folder, low: folder.name.toLowerCase() }))
    .filter(({ low }) => !ready || ((typed.startsWith(".") || !low.startsWith(".")) && low.includes(typed)))
    .sort((a, b) => (ready ? rank(a.low) - rank(b.low) : 0) || Number(b.repo) - Number(a.repo));
  const known = new Set(manage?.repos.map((r) => r.path));
  const pathOf = (name: string) => list!.path.replace(/[\\/]+$/, "") + "/" + name;

  function walk(to: string) {
    setQuery(to);
    setError("");
    box.current?.querySelector("input")?.focus();
  }
  async function take(path: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await added(await client.git("addRepository", { path }));
      close();
    } catch (e) {
      const { text } = problem(e);
      if (text.includes("inside an existing Git")) setFollow({ name: "create", props: { path, name: nameOf(path) } });
      else setError(text);
    }
    setBusy(false);
  }
  async function choose() {
    if (pick) return pick();
    try {
      const path = await client.pickFolder?.("Add a repository");
      if (path) await take(path);
    } catch (e) {
      setError(problem(e).text);
    }
  }
  function keys(e: KeyboardEvent) {
    if (e.key === "ArrowUp" && (e.metaKey || e.ctrlKey) && ready && list?.parent) walk(list.parent);
    else if (e.key === "Tab" && !e.shiftKey && (e.target as HTMLElement).tagName === "INPUT" && ready && typed && matches[0]) walk(dir + matches[0].name + "/");
    else return;
    e.preventDefault();
  }
  const here = ready && !address ? list : null;
  return (
    <Frame close={close} look="palette add">
      <div className="adding" ref={box} onKeyDown={keys}>
        <header>
          <Title>Add a repository</Title>
          {here?.parent && (
            <button className="link" title={mac ? "⌘↑" : "Ctrl+↑"} onClick={() => walk(here.parent!)}>
              <ArrowUp />
              Folder above
            </button>
          )}
        </header>
        <Finder
          label="Type a folder, or paste an address to clone"
          query={query}
          setQuery={(next) => {
            setQuery(next);
            setError("");
          }}
        >
          {address ? (
            <Option icon={<CloudDownload />} name={`Clone ${guessName(text) || "repository"}…`} note={text} onClick={() => setFollow({ name: "clone", props: { url: text } })} />
          ) : (
            <>
              {list?.repo && !(ready && typed) && (
                <Option icon={<FolderGit2 />} name={nameOf(list.path)} note="The folder you are in" disabled={busy} onClick={() => ready && take(list.path)}>
                  <small>{known.has(list.path) ? "Added" : "Add"}</small>
                </Option>
              )}
              {matches.slice(0, LIMIT).map(({ name, repo }) => (
                <Option
                  key={name}
                  icon={repo ? <FolderGit2 /> : <Folder />}
                  name={name}
                  disabled={busy}
                  onClick={() => ready && (repo ? take(pathOf(name)) : walk(dir + name + "/"))}
                >
                  {repo ? <small>{known.has(pathOf(name)) ? "Added" : "Add"}</small> : <ChevronRight />}
                </Option>
              ))}
              {matches.length > LIMIT && <p>Type to find one of {(matches.length - LIMIT).toLocaleString()} more</p>}
              {ready && "error" in found && <p>{found.error}</p>}
              {here && !matches.length && (typed ? <NoMatch text={typed} /> : !here.repo && <p>There are no folders in here.</p>)}
            </>
          )}
        </Finder>
        {error && <div role="alert">{error}</div>}
        <footer>
          <button className="plain" disabled={busy} onClick={choose}>
            {mac ? "Choose in Finder…" : "Browse…"}
          </button>
          <button className="plain" disabled={busy || !here} title={here?.path} onClick={() => take(here!.path)}>
            Use this folder
          </button>
        </footer>
      </div>
    </Frame>
  );
}
