import { useState } from "react";
import App from "../App";
import Welcome from "./Welcome";
import { client, repository } from "./client";
import "./desktop.css";

export default function Desktop({ paths, loadError }) {
  const [repos, setRepos] = useState(() =>
    // A path's position is its ID, so number them before skipping empty slots.
    paths?.flatMap((path, id) => (path ? repository(path, id) : [])),
  );
  const [sample, setSample] = useState(false);

  if (repos?.length)
    return <App repos={repos} groups={["Local"]} openFolder={client.open} />;
  if (sample) return <App onExitSample={() => setSample(false)} />;
  return (
    <Welcome
      loadError={loadError}
      onSample={() => setSample(true)}
      onOpen={async () => {
        const repo = await client.open();
        if (repo) setRepos([repo]);
      }}
    />
  );
}
