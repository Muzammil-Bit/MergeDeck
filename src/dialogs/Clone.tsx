import { useEffect, useState } from "react";
import { Form } from "./Dialog";
import { guessName, joinPath, parentOf } from "../data/repo";
import { setSettings, useSettings } from "../data/settings";
import type { Work } from "../data/api";
import type { FormConfig, FormOption, Next, ViewArgs, ViewProps } from "../types";

// "owner/name" is short for a repository on GitHub.
const addressOf = (text: string) => (/^[\w.-]+\/[\w.-]+$/.test(text.trim()) ? `https://github.com/${text.trim()}.git` : text.trim());

export default function Clone({ client, close, added, url = "" }: Pick<ViewProps, "client" | "close" | "added"> & ViewArgs["clone"]) {
  const { cloneFolder } = useSettings();
  // Without an answer the address still works.
  const [picks, setPicks] = useState<FormOption[]>([]);
  useEffect(() => {
    client.git("cloneable").then((found) => setPicks(found.map(({ name, url, site }) => ({ value: url, label: name, hint: site }))), () => {});
  }, []);
  const config: FormConfig<{ url: string; path: string; branch: string }> = {
    title: "Clone a repository",
    fields: [
      {
        name: "url",
        label: "Address",
        value: url,
        placeholder: "https://github.com/owner/name or owner/name",
        hint: picks.length ? "Or type a part of the name to find it in your accounts." : undefined,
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
      { name: "branch", label: "Branch", placeholder: "The default branch" },
    ],
    confirm: "Clone",
    working: "Cloning…",
    validate: ({ url, path }) => !url.trim() || !path.trim(),
    run: ({ url, path, branch }, progress) => {
      const work = client.git("clone", { url: addressOf(url), path: path.trim(), branch: branch.trim() }, progress);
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
