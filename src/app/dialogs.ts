import { useCallback, useEffect, useState } from "react";
import { problem } from "../data/repo";
import { getSettings } from "../data/settings";
import type { Ask, Dialogs, FormConfig, Next, NextDialog, Notify, OpenDialog, OpenView, ShownView } from "../types";

// Dialogs are never the first thing on screen, so they load after it. React's own way of waiting
// for code can hold a dialog back for 300 ms, so this only opens one once its code is there.
export const loadDialogs = () => import("../dialogs/views");

/** The one dialog that is open, and the ways to open another. */
export function useDialogs(notify: Notify) {
  // Kept as state, because a hot update resets variables outside of components while a dialog stays open.
  const [dialogs, setDialogs] = useState<Dialogs>();
  const load = useCallback(async () => {
    const found = await loadDialogs();
    setDialogs(found);
    return found;
  }, []);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const open = useCallback(
    (next: NextDialog) => void load().then(() => setDialog((now) => ({ key: performance.now(), swap: !!now, ...next }))),
    [],
  );
  // The form hands back the values of the fields it was given, whatever their names are.
  const ask = useCallback((config: FormConfig): void => {
    if (config.remember && getSettings().silent[config.remember]) {
      const next = (config: Next) => config && ask(config);
      return void Promise.resolve(config.run?.({}, () => {})).then(next, (e) => notify(problem(e).text, true));
    }
    open({ config });
  }, []) as Ask;
  useEffect(() => {
    const timer = setTimeout(load, 500);
    return () => clearTimeout(timer);
  }, []);
  // A name only ever comes with the props of its own dialog, but TypeScript loses that inside of here.
  const openView = useCallback<OpenView>((name, ...[props = {}]) => open({ name, props } as ShownView), []);
  // Another dialog may have opened in the meantime. Only close this one.
  const close = (key: number, next?: Next) => {
    if (next && next.title) open({ config: next });
    else setDialog((now) => (now?.key === key ? { ...now, closing: true } : now));
  };
  const gone = (key: number) => setDialog((now) => (now?.key === key ? null : now));
  return { dialogs, load, dialog, ask, openView, close, gone };
}
