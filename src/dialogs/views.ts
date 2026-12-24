import Add from "./Add";
import Clone from "./Clone";
import Config from "./Config";
import Create from "./Create";
import Merge from "./Merge";
import NewBranch from "./NewBranch";
import Palette from "./Palette";
import Project from "./Project";
import { NewPullRequest, Pulls } from "./Pulls";
import Settings from "./Settings";
import Shortcuts from "./Shortcuts";
import Worktrees from "./Worktrees";
import type { Views } from "../types";

export { Form } from "./Dialog";

/** Every dialog by the name it is opened with. */
export const views = {
  add: Add,
  clone: Clone,
  config: Config,
  create: Create,
  merge: Merge,
  newBranch: NewBranch,
  newPull: NewPullRequest,
  palette: Palette,
  project: Project,
  pulls: Pulls,
  settings: Settings,
  shortcuts: Shortcuts,
  worktrees: Worktrees,
} satisfies Views;
