import { useEffect, useState } from "react";
import { isBusy, problem } from "../data/repo";
import type { Ask, Client, Notify, Repo } from "../types";

const updateEvery = 4 * 60 * 60 * 1000;

/** New versions of the app. */
export function useUpdates(client: Client, automatic: boolean, repos: () => Repo[], notify: Notify, ask: Ask) {
  const [newVersion, setNewVersion] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const findUpdate = async () => {
    const version = await client.findUpdate!();
    setNewVersion(version);
    return version;
  };
  useEffect(() => {
    if (!client.findUpdate) return;
    if (!automatic) return void client.forgetUpdate!().then(() => setNewVersion(null));
    // Nobody asked for this, so a problem only goes to the log.
    const look = () => void findUpdate().catch(() => {});
    const soon = setTimeout(look, 10000);
    const timer = setInterval(look, updateEvery);
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [automatic]);
  async function checkForUpdate() {
    notify("Looking for updates…");
    try {
      const version = await findUpdate();
      if (version) notify(`Merge Deck ${version} is ready.`, false, { label: "Restart to update", run: restart });
      else notify("Merge Deck is up to date.");
    } catch (e) {
      notify(problem(e).text, true);
    }
  }
  async function installUpdate() {
    if (repos().some((r) => isBusy(r) || r.switching)) throw "Git is still working. Restart when it is done.";
    setRestarting(true);
    try {
      await client.installUpdate!();
    } finally {
      setRestarting(false);
    }
  }
  function restart() {
    const names = (list: Repo[]) => list.map((r) => r.name).join(", ");
    const undo = repos().filter((r) => r.undo);
    const amend = repos().filter((r) => r.amend);
    if (!undo.length && !amend.length) return void installUpdate().catch((e) => notify(problem(e).text, true));
    ask({
      title: "Restart to update?",
      text: [
        undo.length && `The last action can no longer be undone afterwards in ${names(undo)}.`,
        amend.length && `The changed message of the commit you are amending is lost in ${names(amend)}.`,
      ].filter(Boolean).join(" "),
      confirm: "Restart",
      working: "Restarting…",
      run: installUpdate,
    });
  }
  return { newVersion, restarting, restart, checkForUpdate };
}
