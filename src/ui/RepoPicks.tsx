import Avatar from "./Avatar";
import type { Project, Repo } from "../types";

// Ticks the repositories of a project. Behind each one stand the other projects that have it.
export default function RepoPicks({
  repos,
  projects,
  project,
  value,
  onChange,
}: {
  repos: Repo[];
  projects: Project[];
  project?: Project | null;
  value: number[];
  onChange: (value: number[]) => void;
}) {
  return repos.map((repo) => (
    <label key={repo.id} className="pick" title={repo.path}>
      <input
        type="checkbox"
        checked={value.includes(repo.id)}
        onChange={(e) => onChange(e.target.checked ? [...value, repo.id] : value.filter((id) => id !== repo.id))}
      />
      <Avatar repo={repo} />
      <span>{repo.name}</span>
      <small>
        {projects
          .filter((p) => p.id !== project?.id && p.repos.includes(repo.id))
          .map((p) => p.name)
          .join(", ")}
      </small>
    </label>
  ));
}
