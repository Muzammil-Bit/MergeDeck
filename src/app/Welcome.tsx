import { useEffect, useRef, useState } from "react";
import { Hero } from "../ui/Empty";
import { nameOf, problem } from "../data/repo";
import { mac } from "../data/platform";
import { Presence } from "../ui/presence";
import { loadDialogs } from "./dialogs";
import Shown from "../dialogs/Shown";
import type { Client, Dialogs, ShownView } from "../types";

// Only these can open before there is a repository.
type View = ShownView<"add" | "clone" | "create">;
type Opened = View & { key: number; closing?: boolean };

export default function Welcome({
  client,
  onAdded,
  onSample,
  loadError,
}: {
  client: Client;
  onAdded: (id: number) => Promise<void>;
  onSample: () => void;
  loadError?: string;
}) {
  const [error, setError] = useState(loadError);
  const [dialogs, setDialogs] = useState<Dialogs>();
  const [dialog, setDialog] = useState<Opened | null>(null);
  const show = (view: View) =>
    loadDialogs().then((loaded) => {
      setDialogs(loaded);
      setDialog({ key: performance.now(), ...view });
    });
  async function add(path: string) {
    try {
      await onAdded(await client.git("addRepository", { path }));
    } catch (e) {
      const { code, text } = problem(e);
      if (code === "plain") await show({ name: "create", props: { path, name: nameOf(path) } });
      else setError(text);
    }
  }
  function open() {
    setError("");
    show({ name: "add", props: {} });
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (mac ? e.metaKey : e.ctrlKey) &&
        e.key.toLowerCase() === "o" &&
        !e.altKey &&
        !e.shiftKey &&
        !e.repeat
      ) {
        e.preventDefault();
        if (!loadError && (!dialog || dialog.closing)) open();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    if (loadError || !client.onDropFolders) return;
    const stop = client.onDropFolders(([path]) => path && latest.current(path), () => {});
    return () => void stop.then((end) => end());
  }, []);
  const close = () => setDialog((now) => now && { ...now, closing: true });
  return (
    <main className="welcome">
      <div className="welcome-drag" data-tauri-drag-region="" />
      <Hero />
      <h1>Welcome to Merge Deck</h1>
      <p>
        Open a repository, then group the ones you work on together into a
        project.
      </p>
      {loadError ? (
        <button className="primary" onClick={() => window.location.reload()}>
          <span>Retry loading repositories</span>
        </button>
      ) : (
        <>
          <button
            className="primary"
            onClick={open}
            title={mac ? "⌘O" : "Ctrl+O"}
            aria-keyshortcuts={mac ? "Meta+O" : "Control+O"}
          >
            <span>Open repository</span>
          </button>
          <button className="sample-button" onClick={() => show({ name: "clone", props: {} })}>
            Clone repository
          </button>
          <button className="sample-button" onClick={() => show({ name: "create", props: {} })}>
            Create repository
          </button>
        </>
      )}
      <button className="sample" onClick={onSample}>
        Try a sample project
      </button>
      {error && <p role="alert">{error}</p>}
      <small>The sample stays inside Merge Deck and never touches your files.</small>
      {dialog && dialogs && (
        <Presence value={{ closing: dialog.closing, gone: () => setDialog((now) => (now?.key === dialog.key ? null : now)) }}>
          <Shown key={dialog.key} views={dialogs.views} view={dialog} given={{ client, close, added: onAdded }} />
        </Presence>
      )}
    </main>
  );
}
