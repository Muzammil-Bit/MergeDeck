import Avatar from "./Avatar";

// Ticks the repositories of a project. Behind each one stand the other projects that have it.
export default function RepoPicks({ repos, projects, project, value, onChange }) {
  return repos.map((repo) => (
    <label key={repo.id} className="pick" title={repo.path}>
      <input
        type="checkbox"
        checked={value.includes(repo.id)}
        onChange={(e) => onChange(e.target.checked ? [...value, repo.id] : value.filter((id) => id !== repo.id))}
      />
      <Avatar repo={repo} size={20} />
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
