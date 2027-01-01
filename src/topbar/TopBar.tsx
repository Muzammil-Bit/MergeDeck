import { Fragment, type ReactNode, useRef, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Menu } from "@base-ui/react/menu";
import { ArrowDown, ArrowDownUp, ArrowUp, Check, ChevronDown, ChevronsUp, Cloud, CloudAlert, CloudUpload, GitBranch, LoaderCircle, type LucideIcon, RefreshCw, Tag } from "lucide-react";
import Avatar from "../ui/Avatar";
import BranchMenu from "./BranchMenu";
import ProjectMenu, { type ProjectMenuProps } from "./ProjectMenu";
import { usePreload } from "../data/branches";
import { keys, showKey } from "../app/commands";
import { Dnd } from "../app/dnd";
import { deafWhen } from "../ui/presence";
import { useFresh } from "../ui/fresh";
import { branchOf, plural, syncPlan, tracking, working } from "../data/repo";
import { sharedBranch } from "../data/together";
import { showDate } from "../data/settings";
import type { SyncAction } from "../data/api";
import type {
  Act,
  Branch,
  Client,
  Repo,
  TopMenu,
} from "../types";

interface Props extends ProjectMenuProps {
  client: Client;
  group: Repo[];
  menu: TopMenu | null;
  setMenu: (menu: TopMenu | null) => void;
  act: Act;
  onExitSample?: () => void;
  /** The version of the app that is downloaded and waits for a restart. */
  newVersion: string | null;
  restarting: boolean;
  onRestart: () => void;
  /** Commits are being dragged. */
  picking: boolean;
  openWorktree: (repo: Repo, branch: Branch) => void;
  setRemote: (remote: string) => void;
}

function Segment({
  className,
  icon,
  label,
  value,
  title,
  busy,
  open,
  setOpen,
  children,
}: {
  className: string;
  icon?: ReactNode;
  /** Names the menu. */
  label: string;
  value: string;
  title: string;
  busy?: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  children: ReactNode;
}) {
  // A closing menu stays mounted for a moment. Reopening it then must not bring back its old state.
  const [wasOpen, setWasOpen] = useState(open);
  const [opening, setOpening] = useState(0);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOpening(opening + 1);
  }
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={"segment " + className} title={title} aria-busy={!!busy}>
        {icon}
        <b>{value}</b>
        {busy ? <LoaderCircle className="spin" /> : <ChevronDown />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={5} collisionPadding={8} className="positioner">
          <Popover.Popup className={`popup ${className}-menu`} aria-label={label} {...deafWhen(!open)}>
            <Fragment key={opening}>{children}</Fragment>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The one button that does what makes most sense now. */
interface Main {
  icon: LucideIcon;
  label: string;
  title: string;
  /** How far a running one is. */
  note?: string | null;
  action?: SyncAction;
  run?: () => unknown;
}

// A branch that is not published yet has no count.
function amount(what: "pull" | "push", list: Repo[]) {
  const counts = list.map((r) => tracking(r)[what === "pull" ? "behind" : "ahead"]);
  return {
    label: (what === "pull" ? "Pull" : "Push") + (counts.every(Boolean) ? " " + counts.reduce((a, b) => a + b, 0).toLocaleString() : ""),
    title: list.map((r, i) => `${r.name}: ${counts[i] ? plural(counts[i], "commit") : "new branch"}`).join("\n"),
  };
}

function Sync({ repo, group, all, act, setRemote }: Props) {
  const { sync } = act;
  const bar = useRef<HTMLDivElement>(null);
  const t = tracking(repo);
  const plan = syncPlan(group);
  const several = group.length > 1;
  const everything = (what: "pull" | "push", list: Repo[]) => ({ ...amount(what, list), run: () => act.syncAll(group, what) });
  const reachable = group.filter((r) => tracking(r).remote);
  const syncing = all ? group.find((r) => r.syncing) : repo;
  const busy = syncing?.syncing;
  // The oldest answer counts, because one that failed has none.
  const fresh = useFresh(Math.min(...(all ? reachable : [repo]).map((r) => r.checked ?? 0)));
  const fetchAll = () => sync(reachable, "fetch");
  const fetched = repo.status?.fetched ? "Fetched " + showDate(repo.status.fetched) : "Never fetched";
  const counts = [
    t.ahead > 0 && `${plural(t.ahead, "commit")} to push to ${t.target}`,
    t.behind > 0 && `${plural(t.behind, "commit")} to pull from ${t.target}`,
  ].filter(Boolean).join("\n");
  const unchecked = (all ? reachable : [repo]).filter((r) => r.unchecked);
  const missed = unchecked.map((r) => `${r.name}: ${r.unchecked}`).join("\n");
  const again = { icon: RefreshCw, label: "Fetch" };
  const done = { icon: Check, label: "Up to date" };
  const pulls = all && !busy && plan.push.length && plan.pull.length ? everything("pull", plan.pull) : null;
  let main: Main;
  if (busy) main = { icon: RefreshCw, label: working[busy], title: syncing!.name, note: syncing!.progress };
  else if (all) {
    if (plan.push.length) main = { icon: ArrowUp, ...everything("push", plan.push) };
    else if (plan.pull.length) main = { icon: ArrowDown, ...everything("pull", plan.pull) };
    else if (missed) main = { icon: CloudAlert, label: "Fetch failed", title: missed, run: () => sync(unchecked, "fetch") };
    else if (reachable.length) main = { ...(fresh && !plan.stuck.length ? done : again), title: `Fetch ${reachable.map((r) => r.name).join(", ")}`, run: fetchAll };
    else main = { icon: RefreshCw, label: "No remote", title: "Nothing to sync with" };
  } else if (t.rewritten) main = { icon: ChevronsUp, label: "Force push " + t.ahead.toLocaleString(), title: `Your rewritten commits replace those on ${t.target}`, run: () => act.force(repo) };
  else if (t.behind) main = { icon: ArrowDown, label: "Pull " + t.behind.toLocaleString(), title: counts, action: "pull" };
  else if (t.ahead) main = { icon: ArrowUp, label: "Push " + t.ahead.toLocaleString(), title: counts, action: "push" };
  else if (t.canSync && !t.published)
    main = { icon: CloudUpload, label: "Publish branch", title: `${repo.status!.branch} is not on ${t.remote} yet`, action: "publish" };
  else if (t.remote && missed) main = { icon: CloudAlert, label: "Fetch failed", title: missed, action: "fetch" };
  else if (t.remote) main = { ...(fresh && t.published ? done : again), title: `Fetch ${t.remote}\n${fetched}`, action: "fetch" };
  else main = { icon: RefreshCw, label: repo.status ? "No remote" : "Fetch", title: repo.status ? "Nothing to sync with" : "" };
  const Icon = main.icon;
  const only = [repo];
  return (
    <div className="sync" ref={bar}>
      <button
        className="segment"
        disabled={!main.action && !main.run}
        aria-busy={!!busy}
        title={main.title}
        onClick={main.run ?? (() => sync(only, main.action!))}
      >
        <Icon className={busy ? "spin" : ""} />
        <b>{main.label}</b>
        {main.note && <small>{main.note}</small>}
      </button>
      {pulls && (
        <button className="segment also-pull" title={pulls.title} onClick={pulls.run}>
          <ArrowDown />
          <b>{pulls.label}</b>
        </button>
      )}
      <Menu.Root>
        <Menu.Trigger
          className="segment more"
          aria-label="More sync options"
          disabled={!reachable.length || !!busy}
          aria-busy={!!busy}
        >
          <ChevronDown />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner anchor={bar} align="end" sideOffset={5} collisionPadding={8} className="positioner">
            <Menu.Popup className="popup menu sync-menu">
              {!all && t.remote && (
                <>
                  <Menu.Item
                    className="option"
                    onClick={() => sync(only, "fetch")}
                  >
                    <RefreshCw />
                    <span className="names">Fetch {t.remote}</span>
                  </Menu.Item>
                  <Menu.Item
                    className="option"
                    disabled={!t.canSync}
                    title={t.target}
                    onClick={() => sync(only, "pull")}
                  >
                    <ArrowDown />
                    <span className="names">Pull from {t.remote}</span>
                  </Menu.Item>
                  <Menu.Item
                    className="option"
                    disabled={!t.canSync}
                    title={t.target}
                    onClick={() => sync(only, t.published ? "push" : "publish")}
                  >
                    {t.published ? <ArrowUp /> : <CloudUpload />}
                    <span className="names">{t.published ? "Push" : "Publish"} to {t.remote}</span>
                  </Menu.Item>
                  {t.ahead > 0 && t.behind > 0 && (
                    <Menu.Item className="option" onClick={() => act.integrate(repo)}>
                      <ArrowDownUp />
                      Merge or rebase…
                    </Menu.Item>
                  )}
                  {t.published && (
                    <Menu.Item className="option" onClick={() => act.force(repo)}>
                      <ChevronsUp />
                      Force push…
                    </Menu.Item>
                  )}
                  <Menu.Item className="option" onClick={() => act.pushTag(repo)}>
                    <Tag />
                    Push all tags
                  </Menu.Item>
                </>
              )}
              {!all && t.remote && several && <hr />}
              {reachable.length > 1 && (
                <Menu.Item className="option" onClick={fetchAll}>
                  <RefreshCw />
                  Fetch all {reachable.length} repositories
                </Menu.Item>
              )}
              {several && (
                <>
                  <Menu.Item className="option" disabled={!plan.pull.length} onClick={() => act.syncAll(group, "pull")}>
                    <ArrowDown />
                    Pull all
                    {plan.pull.length > 0 && <kbd>{plan.pull.length}</kbd>}
                  </Menu.Item>
                  <Menu.Item className="option" disabled={!plan.push.length} onClick={() => act.syncAll(group, "push")}>
                    <ArrowUp />
                    Push all
                    {plan.push.length > 0 && <kbd>{plan.push.length}</kbd>}
                  </Menu.Item>
                </>
              )}
              {!all && t.remotes.length > 1 && (
                <Menu.RadioGroup value={t.remote} onValueChange={setRemote}>
                  <hr />
                  {t.remotes.map((name) => (
                    <Menu.RadioItem
                      key={name}
                      value={name}
                      className="option"
                      closeOnClick
                    >
                      <Cloud />
                      <span className="names">Use {name}</span>
                      <Menu.RadioItemIndicator className="chosen">
                        <Check />
                      </Menu.RadioItemIndicator>
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioGroup>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

export default function TopBar(props: Props) {
  const { project, repo, group, all, menu, setMenu, onExitSample, newVersion, restarting, onRestart, picking } = props;
  usePreload(props.client, group);
  const close = () => setMenu(null);
  const toggle = (name: TopMenu["name"]) => (open: boolean) => setMenu(open ? { name } : null);
  // The branch menu keeps its content while it fades out.
  const [branchMenu, setBranchMenu] = useState<Extract<TopMenu, { name: "branch" }> | null>(null);
  if (menu?.name === "branch" && menu !== branchMenu) setBranchMenu(menu);
  const { status } = repo;
  const switching = all ? group.find((r) => r.switching) : repo.switching && repo;
  const shared = all && sharedBranch(group);
  const label = switching
    ? switching.switching!
    : all
      ? shared
        ? shared.name
        : "Different branches"
      : (status?.operation?.branch ?? branchOf(repo));
  const branchTitle = switching
    ? `Switching branch… ${switching.progress ?? ""}`
    : all
      ? shared && shared.count < group.length
        ? `Branch in ${shared.count} of ${group.length} repositories`
        : "Branch in all repositories"
      : group.length > 1
        ? "Branch in " + repo.name
        : "Branch";
  return (
    <div className="topbar" data-tauri-drag-region="">
      <Segment
        className="project"
        icon={group.length === 1 && <Avatar repo={repo} size={16} />}
        label={project ? "Project" : "Repository"}
        value={project?.name ?? repo.name}
        title={`${project ? "Project" : "Repository"}: ${project?.name ?? repo.name} (${showKey(keys.project)})`}
        open={menu?.name === "project"}
        setOpen={toggle("project")}
      >
        <ProjectMenu {...props} close={close} />
      </Segment>
      <Dnd drop={{ id: "to-branch", data: { type: "branches", id: repo.id }, disabled: !picking }}>
        {({ ref }) => (
          <div className={"branches" + (picking ? " target" : "")} ref={ref}>
            <Segment
              className="branch-name"
              icon={<GitBranch />}
              label={branchTitle}
              busy={!!switching}
              value={picking ? "Drop to copy to a branch" : label}
              title={`${branchTitle}: ${label} (${showKey("CmdOrCtrl+B")})`}
              open={menu?.name === "branch"}
              setOpen={toggle("branch")}
            >
              {branchMenu && <BranchMenu key={branchMenu.mode} {...props} menu={branchMenu} close={close} />}
            </Segment>
          </div>
        )}
      </Dnd>
      <span className="grow" data-tauri-drag-region="" />
      {newVersion && (
        <button className="topbar-link" title={`Merge Deck ${newVersion} is downloaded`} disabled={restarting} onClick={onRestart}>
          {restarting ? "Restarting…" : "Restart to update"}
        </button>
      )}
      <Sync key={all ? "all" : repo.id} {...props} />
      {onExitSample && (
        <button className="exit-sample topbar-link" onClick={onExitSample}>
          Exit sample
        </button>
      )}
    </div>
  );
}
