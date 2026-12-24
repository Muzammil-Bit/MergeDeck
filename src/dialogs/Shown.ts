import { type ComponentType, createElement } from "react";
import type { Repo, ShownView, ViewArgs, ViewName } from "../types";

/** Draws a dialog by its name. `given` is what the place that opens it hands to every dialog. */
export default function Shown<K extends ViewName, P extends object>({
  views,
  view: { name, props },
  given,
  fresh,
}: {
  views: { [N in K]: ComponentType<P & ViewArgs[N]> };
  view: ShownView<K>;
  given: P;
  /** The repository a dialog was opened for changes while it is open. */
  fresh?: (repo: Repo) => Repo;
}) {
  const repo = fresh && "repo" in props && props.repo ? { repo: fresh(props.repo) } : null;
  return createElement(views[name], { ...given, ...props, ...repo });
}
