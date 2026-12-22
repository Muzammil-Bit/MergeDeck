import { useEffect, useState } from "react";
import App from "../App";
import { sampleClient } from "../sample";
import Welcome from "./Welcome";

export function Sample({ onExit }) {
  const [client] = useState(sampleClient);
  const [initial, setInitial] = useState(null);
  useEffect(() => {
    client.load().then(setInitial);
  }, []);
  return (
    initial && <App client={client} initial={initial} onExitSample={onExit} />
  );
}

export default function Desktop({ client, loaded, loadError }) {
  const [initial, setInitial] = useState(loaded);
  const [sample, setSample] = useState(false);
  if (initial?.repos.length) return <App client={client} initial={initial} />;
  if (sample) return <Sample onExit={() => setSample(false)} />;
  return (
    <Welcome
      loadError={loadError}
      onSample={() => setSample(true)}
      onOpen={async () => {
        const repo = await client.open();
        if (repo) setInitial({ projects: [], ...initial, repos: [repo] });
      }}
    />
  );
}
