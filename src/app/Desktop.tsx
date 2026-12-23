import { useEffect, useState } from "react";
import App from "./App";
import { sampleClient } from "../data/sample";
import type { Client, Loaded } from "../types";
import Welcome from "./Welcome";

export function Sample({ onExit }: { onExit?: () => void }) {
  const [client] = useState(sampleClient);
  const [initial, setInitial] = useState<Loaded | null>(null);
  useEffect(() => {
    client.load().then(setInitial);
  }, []);
  return (
    initial && <App client={client} initial={initial} onExitSample={onExit} />
  );
}

export default function Desktop({ client, loaded, loadError }: { client: Client; loaded?: Loaded; loadError?: string }) {
  const [initial, setInitial] = useState(loaded);
  const [sample, setSample] = useState(false);
  if (initial?.repos.length) return <App client={client} initial={initial} />;
  if (sample) return <Sample onExit={() => setSample(false)} />;
  return (
    <Welcome
      client={client}
      loadError={loadError}
      onSample={() => setSample(true)}
      onAdded={async () => setInitial(await client.load())}
    />
  );
}
