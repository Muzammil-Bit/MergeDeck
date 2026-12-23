import { type ComponentType, useEffect, useRef, useState } from "react";
import { Hero } from "../ui/Empty";
import { nameOf, problem } from "../data/repo";
import { Presence } from "../ui/presence";
import type { Client, ViewArgs, ViewProps } from "../types";

// Only these two can open before there is a repository.
type Opened = "clone" | "create";
interface Dialog {
  key: number;
  name: Opened;
  props?: ViewArgs[Opened];
  closing?: boolean;
}

const load = () => import("../dialogs/views");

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(loadError);
  const [views, setViews] = useState<Awaited<ReturnType<typeof load>>>();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const show = (name: Opened, props?: ViewArgs[Opened]) =>
    load().then((loaded) => {
      setViews(loaded);
      setDialog({ key: performance.now(), name, props });
    });
  const mac = navigator.platform.startsWith("Mac");
  async function add(path: string) {
    try {
      await onAdded(await client.git("addRepository", { path }));
    } catch (e) {
      const { text } = problem(e);
      if (text.includes("inside an existing Git")) await show("create", { path, name: nameOf(path) });
      else setError(text);
    }
  }
  async function open() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const path = await client.pickFolder?.("Open a repository");
      if (path) await add(path);
    } catch (e) {
      setError(problem(e).text);
    } finally {
      setBusy(false);
    }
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
  const View = dialog && (views![dialog.name] as ComponentType<Pick<ViewProps, "client" | "close" | "added">>);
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
            disabled={busy}
            onClick={() => void open()}
            title={mac ? "⌘O" : "Ctrl+O"}
            aria-keyshortcuts={mac ? "Meta+O" : "Control+O"}
          >
            <span>{busy ? "Choosing a folder…" : "Open repository"}</span>
          </button>
          <button className="sample-button" onClick={() => show("clone")} disabled={busy}>
            Clone repository
          </button>
          <button className="sample-button" onClick={() => show("create")} disabled={busy}>
            Create repository
          </button>
        </>
      )}
      <button className="sample" onClick={onSample} disabled={busy}>
        Try a sample project
      </button>
      {error && <p role="alert">{error}</p>}
      <small>The sample stays inside Merge Deck and never touches your files.</small>
      {View && (
        <Presence value={{ closing: dialog.closing, gone: () => setDialog((now) => (now?.key === dialog.key ? null : now)) }}>
          <View key={dialog.key} client={client} close={close} added={onAdded} {...dialog.props} />
        </Presence>
      )}
    </main>
  );
}
