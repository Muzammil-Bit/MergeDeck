import { useEffect } from "react";
import type { Workspace } from "./workspace";
import type { Project } from "../data/api";
import type { Client, Draft, KnownRepo, SharedDraft } from "../types";

// What is still there after a restart: what is open, and messages nobody committed yet.
const sessionKey = "relay.session.v2";
const draftsKey = "mergedeck.drafts";

/** What is open: a project, or one repository by itself. */
export interface Opened {
  project: number | null;
  repo: number | null;
}
interface Session {
  view: Opened;
  layouts: Record<string, Workspace>;
  /** The projects that show all of their repositories together. */
  together: Record<string, boolean>;
  width: number;
}
/** Messages of commits that nobody made yet. */
interface Drafts {
  /** For all repositories of a project together. */
  shared: Record<string, Draft>;
  repos: Record<number, Draft>;
}

export const emptyDraft: SharedDraft = { summary: "", body: "", coauthors: null, signOff: null, skipHooks: false };

const textOf = ({ summary, body, coauthors }: Draft): Draft => ({ summary, body, coauthors });
export const written = <K extends string | number>(drafts: [K, Draft][]) =>
  Object.fromEntries(drafts.filter(([, d]) => d.summary || d.body || d.coauthors).map(([key, d]) => [key, textOf(d)]));

export function restore(saved: Opened | null | undefined, repos: KnownRepo[], projects: Project[]): Opened {
  const known = (id: number | null | undefined) => repos.some((r) => r.id === id);
  const project = projects.find((p) => p.id === saved?.project);
  if (project?.repos.some(known)) return { project: project.id, repo: null };
  if (!project && known(saved?.repo)) return { project: null, repo: saved!.repo };
  const first = projects.find((p) => p.repos.some(known));
  return first
    ? { project: first.id, repo: null }
    : { project: null, repo: repos[0].id };
}

function read<T>(client: Client, key: string): Partial<T> | null {
  if (client.sample) return null;
  try {
    return JSON.parse(localStorage.getItem(key)!);
  } catch {
    return null; // Storage may be unavailable in a private window.
  }
}
export const readSession = (client: Client) => read<Session>(client, sessionKey);
export const readDrafts = (client: Client) => read<Drafts>(client, draftsKey);

function useStored(client: Client, key: string, text: string) {
  useEffect(() => {
    if (client.sample) return;
    try {
      localStorage.setItem(key, text);
    } catch {
      // Keep it in memory when storage is unavailable.
    }
  }, [text]);
}
export function useSavedSession(client: Client, session: Session, drafts: Drafts) {
  useStored(client, sessionKey, JSON.stringify(session));
  useStored(client, draftsKey, JSON.stringify(drafts));
}
