import { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import App from "../App";
import { client, repository } from "./client";
import "./desktop.css";

export default function Desktop() {
  const [repos, setRepos] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    client.repositories().then(
      (paths) => setRepos(paths.map(repository)),
      (e) => setError(String(e)),
    );
  }, []);

  async function open() {
    setBusy(true);
    setError("");
    try {
      const repo = await client.open();
      if (repo) setRepos([repo]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  if (repos?.length)
    return <App repos={repos} groups={["Local"]} openFolder={client.open} />;
  return (
    <main className="study editor welcome">
      <div className="welcome-drag" data-tauri-drag-region="" />
      <h1>Relay</h1>
      {repos && (
        <button disabled={busy} onClick={open}>
          <FolderOpen /> Open repository
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
