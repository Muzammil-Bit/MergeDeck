import { useEffect, useState } from "react";
import { Form } from "./Dialog";
import { ignores, licenses } from "./templates";
import { windows } from "../data/platform";
import { joinPath } from "../data/repo";
import { setSettings, useSettings } from "../data/settings";
import type { Identity } from "../data/api";
import type { FormConfig, ViewArgs, ViewProps } from "../types";

const list = (values: string[]) => values.map((value) => ({ value, label: value || "None" }));

// Windows refuses more characters, and drops dots at the end.
const folderName = (name: string) => (windows ? name.replace(/[\\/:<>"|?*]+/g, "-").replace(/[. ]+$/, "") || "-" : name.replace(/[\\/:]+/g, "-"));

export default function Create({
  client,
  close,
  added,
  path = "",
  name = "",
}: Pick<ViewProps, "client" | "close" | "added"> & ViewArgs["create"]) {
  const { cloneFolder } = useSettings();
  const [identity, setIdentity] = useState<Pick<Identity, "name" | "defaultBranch"> | null>(null);
  useEffect(() => {
    client.git("identity").then(setIdentity, () => setIdentity({ name: "", defaultBranch: "" }));
  }, []);
  if (!identity) return null;
  const config: FormConfig<{ name: string; description: string; folder: string; readme: boolean; ignore: string; license: string }> = {
    title: "Create a repository",
    text: path && "This folder is not a Git repository yet. Its files stay as they are.",
    fields: [
      { name: "name", label: "Name", value: name, placeholder: "my-project" },
      { name: "description", label: "Description", placeholder: "Optional" },
      ...(path ? [] : [{ name: "folder" as const, label: "Inside this folder", type: "folder" as const, value: cloneFolder }]),
      { name: "readme", type: "check", label: "Add a README", value: !path },
      { name: "ignore", label: "Ignore files of", type: "select", value: "", options: list(["", ...Object.keys(ignores)]) },
      { name: "license", label: "License", type: "select", value: "", options: list(["", ...Object.keys(licenses)]) },
    ],
    confirm: "Create repository",
    validate: (v) => !v.name.trim() || (!path && !v.folder.trim()),
    run: async (v) => {
      const id = await client.git("createRepository", {
        new: {
          path: path || joinPath(v.folder.trim(), folderName(v.name.trim())),
          name: v.name.trim(),
          description: v.description.trim(),
          readme: v.readme,
          ignore: ignores[v.ignore] ?? "",
          license: licenses[v.license]?.(new Date().getFullYear(), identity.name || v.name.trim()) ?? "",
          branch: identity.defaultBranch,
        },
      });
      if (!path) setSettings({ cloneFolder: v.folder.trim() });
      await added(id);
    },
  };
  return <Form client={client} close={close} config={config} />;
}
