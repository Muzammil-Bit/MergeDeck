import { Look, Picture, Tile, icons, suggested, tones } from "../Avatar";
import { useFound } from "../avatars";

function Pick({ name, value, label, checked, onChange, children }) {
  return (
    <label title={label}>
      <input type="radio" name={name} aria-label={label} checked={checked} onChange={() => onChange(value)} />
      {children}
    </label>
  );
}

// Without a choice of their own, repositories get an avatar that fits them.
export default function AvatarPicker({ repo, value, onChange }) {
  const found = useFound(repo.path);
  const now = value ?? suggested(repo, found);
  // Behind a picture, the colour of the icons is the one the repository would have without it.
  const { icon, tone } = now.picture ? { tone: suggested(repo).tone } : now;
  const pictures = found?.pictures ?? [];
  return (
    <div className="avatar-picker">
      <div className="avatar-now">
        <Look repo={repo} found={found} value={now} size={56} />
        <div>
          <strong>{repo.name}</strong>
          <small>
            {value ? "Your own choice" : now.picture ? "Found in " + now.picture : "Chosen by Merge Deck from the name and the files"}
          </small>
          {value && (
            <button type="button" className="link" onClick={() => onChange(null)}>
              Use the suggested one
            </button>
          )}
        </div>
      </div>
      {pictures.length > 0 && (
        <fieldset>
          <legend>From this repository</legend>
          <div className="tones">
            {pictures.map((picture) => (
              <Pick key={picture.file} name="icon" value={picture.file} label={picture.file} checked={picture.file === now.picture} onChange={(picture) => onChange({ picture })}>
                <Picture picture={picture} size={32} />
              </Pick>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend>Icons</legend>
        <div className="icons">
          {Object.entries(icons).map(([key, [label]]) => (
            <Pick key={key} name="icon" value={key} label={label} checked={key === icon} onChange={(icon) => onChange({ icon, tone })}>
              <Tile icon={key} tone={tone} size={28} />
            </Pick>
          ))}
        </div>
      </fieldset>
      {icon && (
        <fieldset>
          <legend>Colour</legend>
          <div className="tones">
            {Object.entries(tones).map(([key, [label, color]]) => (
              <Pick key={key} name="tone" value={key} label={label} checked={key === tone} onChange={(tone) => onChange({ icon, tone })}>
                <span style={{ "--tone": color }} />
              </Pick>
            ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}
