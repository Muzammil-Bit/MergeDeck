import { useEffect, useRef, useState } from "react";
import { nameOf, problem } from "../repo";

let views;
const load = async () => (views ??= await import("../dialogs/views"));

export default function Welcome({ client, onAdded, onSample, loadError }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(loadError);
  const [dialog, setDialog] = useState(null);
  const show = (dialog) => load().then(() => setDialog(dialog));
  const mac = navigator.platform.startsWith("Mac");
  async function add(path) {
    try {
      await onAdded(await client.git("addRepository", { path }));
    } catch (e) {
      const { text } = problem(e);
      if (text.includes("inside an existing Git")) await show({ path, name: nameOf(path) });
      else setError(text);
    }
  }
  async function open() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const path = await client.pickFolder("Open a repository");
      if (path) await add(path);
    } catch (e) {
      setError(problem(e).text);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    function shortcut(e) {
      if (
        (mac ? e.metaKey : e.ctrlKey) &&
        e.key.toLowerCase() === "o" &&
        !e.altKey &&
        !e.shiftKey &&
        !e.repeat
      ) {
        e.preventDefault();
        if (!loadError && !dialog) open();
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
    return () => stop.then((end) => end());
  }, []);
  const close = () => setDialog(null);
  return (
    <main className="welcome">
      <div className="welcome-drag" data-tauri-drag-region="" />
      <h1>Welcome to Relay</h1>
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
          <button className="sample-button" onClick={() => show({})} disabled={busy}>
            Create repository
          </button>
        </>
      )}
      <button className="sample" onClick={onSample} disabled={busy}>
        Try a sample project
      </button>
      {error && <p role="alert">{error}</p>}
      <small>The sample stays inside Relay and never touches your files.</small>
      {dialog === "clone" ? (
        <views.clone client={client} close={close} added={onAdded} />
      ) : (
        dialog && <views.create client={client} close={close} added={onAdded} {...dialog} />
      )}
    </main>
  );
}
