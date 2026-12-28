import { useEffect, useState } from "react";
import { Form } from "./Dialog";
import { guessName, joinPath, parentOf } from "../data/repo";
import { setSettings, useSettings } from "../data/settings";
import type { Work } from "../data/api";
import type { FormConfig, FormOption, Next, ViewArgs, ViewProps } from "../types";

// "owner/name" is short for a repository on GitHub.
const addressOf = (text: string) => (/^[\w.-]+\/[\w.-]+$/.test(text.trim()) ? `https://github.com/${text.trim()}.git` : text.trim());

// Without a user name or password in front.
const hostOf = (address: string) => /^(?:\w+:\/\/)?(?:[^/]*@)?([\w-][\w.-]+)[:/]/.exec(address)?.[1];

const steps: Record<string, string> = {
  Receiving: "Downloading",
  Resolving: "Unpacking",
  Updating: "Writing files",
  Filtering: "Downloading large files",
};

interface Step {
  label: string;
  percent?: number;
  detail?: string;
}

// Git writes lines such as "Receiving objects:  45% (898/1995), 4.16 MiB | 8.22 MiB/s".
function stepOf(line: string): Step | null {
  if (line.startsWith("remote:")) {
    const percent = /(\d+)% \(/.exec(line)?.[1];
    return { label: "Waiting for the server to prepare the files", percent: percent ? Number(percent) : undefined };
  }
  const [, word, percent, done, total, size, speed] = /^(\w+) [\w ]+: +(\d+)% \((\d+)\/(\d+)\)(?:, ([\d.]+ \w+) \| ([\d.]+ \w+\/s))?/.exec(line) ?? [];
  if (!word || !steps[word]) return null;
  return {
    label: steps[word],
    percent: Number(percent),
    detail: size ? `${size} at ${speed}` : `${Number(done).toLocaleString()} of ${Number(total).toLocaleString()}`,
  };
}

function Progress({ label, percent, detail }: Step) {
  return (
    <span className="clone-progress">
      <span className="clone-step">
        <b>{label}</b>
        {detail && <span>{detail}</span>}
        {percent !== undefined && <span className="clone-percent">{percent}%</span>}
      </span>
      {/* Every step starts with its own empty bar instead of sliding back. */}
      <span key={label} className="clone-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span style={{ width: `${percent ?? 0}%` }} />
      </span>
    </span>
  );
}

export default function Clone({ client, close, added, url = "" }: Pick<ViewProps, "client" | "close" | "added"> & ViewArgs["clone"]) {
  const { cloneFolder } = useSettings();
  // Without an answer the address still works.
  const [picks, setPicks] = useState<FormOption[]>([]);
  useEffect(() => {
    client.git("cloneable").then((found) => setPicks(found.map(({ name, url, site }) => ({ value: url, label: name, hint: site }))), () => {});
  }, []);
  const config: FormConfig<{ url: string; path: string }> = {
    title: "Clone a repository",
    fields: [
      {
        name: "url",
        label: "Address",
        value: url,
        placeholder: picks.length ? "Address, or part of a name" : "https://github.com/owner/name or owner/name",
        picks,
        change: (url: string, all) => ({ path: joinPath(parentOf(all.path) || cloneFolder, guessName(url)) }),
      },
      {
        name: "path",
        label: "Folder",
        type: "folder",
        title: "Choose where to clone to",
        value: cloneFolder && cloneFolder + "/" + guessName(url),
        change: (path: string, all, picked) => (picked ? { path: joinPath(path, guessName(all.url)) } : {}),
      },
    ],
    confirm: "Clone",
    working: "Cloning…",
    validate: ({ url, path }) => !url.trim() || !path.trim(),
    run: ({ url, path }, progress) => {
      const address = addressOf(url);
      const host = hostOf(address);
      progress(<Progress label={host ? `Connecting to ${host}` : "Connecting"} />);
      const work = client.git("clone", { url: address, path: path.trim() }, (line) => {
        const step = stepOf(line);
        if (step) progress(<Progress {...step} />);
      });
      const done: Work<Next> = work.then(async (id) => {
        setSettings({ cloneFolder: parentOf(path.trim()) });
        await added(id);
      });
      done.cancel = work.cancel;
      return done;
    },
  };
  return <Form client={client} close={close} config={config} />;
}
