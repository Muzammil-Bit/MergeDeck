import { useEffect, useState } from "react";

export default function Welcome({ onOpen, onSample, loadError }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(loadError);
  const mac = navigator.platform.startsWith("Mac");
  async function open() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onOpen();
    } catch (e) {
      const reason = String(e);
      setError(
        reason.startsWith("Git rev-parse failed")
          ? "Choose a folder inside an existing Git repository."
          : reason,
      );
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
        if (!loadError) open();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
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
        <button
          className="primary"
          disabled={busy}
          onClick={() => void open()}
          title={mac ? "⌘O" : "Ctrl+O"}
          aria-keyshortcuts={mac ? "Meta+O" : "Control+O"}
        >
          <span>{busy ? "Choosing a folder…" : "Open repository"}</span>
        </button>
      )}
      <button className="sample" onClick={onSample} disabled={busy}>
        Try a sample project
      </button>
      {error && <p role="alert">{error}</p>}
      <small>The sample stays inside Relay and never touches your files.</small>
    </main>
  );
}
