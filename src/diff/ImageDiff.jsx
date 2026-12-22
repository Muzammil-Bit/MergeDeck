import { useEffect, useState } from "react";
import { problem } from "../repo";

const types = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  icns: "image/icns",
  tiff: "image/tiff",
  tif: "image/tiff",
  heic: "image/heic",
};
const typeOf = (name) => types[name.slice(name.lastIndexOf(".") + 1).toLowerCase()];
export const isPicture = (name) => !!typeOf(name);

function usePicture(client, id, picture, generation) {
  const [state, setState] = useState({});
  useEffect(() => {
    if (!picture) return setState({});
    let url;
    let active = true;
    client.content(id, picture.at, picture.file).then(
      (bytes) => {
        if (!active) return;
        url = URL.createObjectURL(new Blob([bytes], { type: typeOf(picture.file) }));
        setState({ url, size: bytes.byteLength });
      },
      (e) => active && setState({ error: problem(e).text }),
    );
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, picture?.at, picture?.file, generation]);
  return state;
}

const modes = { side: "Side by side", swipe: "Swipe", onion: "Onion skin", difference: "Difference" };

export default function ImageDiff({ client, id, pictures, generation }) {
  const before = usePicture(client, id, pictures.before, generation);
  const after = usePicture(client, id, pictures.after, generation);
  const [mode, setMode] = useState("side");
  const [amount, setAmount] = useState(50);
  const [shape, setShape] = useState({});
  const both = before.url && after.url;
  const show = (picture, label, key) =>
    picture.url ? (
      <figure key={key}>
        <img
          src={picture.url}
          alt={label}
          onLoad={(e) => {
            const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
            setShape((s) => ({ ...s, [key]: `${width} × ${height}` }));
          }}
        />
        <figcaption>
          {label} {shape[key]}
          {picture.size > 0 && ` · ${Math.max(1, Math.round(picture.size / 1024)).toLocaleString()} KB`}
        </figcaption>
      </figure>
    ) : picture.error ? (
      <p key={key}>{picture.error}</p>
    ) : null;
  const active = both ? mode : "side";
  return (
    <div className="pictures">
      {both && (
        <div className="modes" role="tablist" aria-label="Compare pictures">
          {Object.entries(modes).map(([key, label]) => (
            <button key={key} role="tab" aria-selected={mode === key} onClick={() => setMode(key)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {active === "side" ? (
        <div className="beside-pictures">
          {show(before, pictures.after ? "Before" : "Deleted", "before")}
          {show(after, pictures.before ? "After" : "Added", "after")}
        </div>
      ) : (
        <>
          <div className={"stack " + active}>
            <img src={before.url} alt="Before" />
            <img
              src={after.url}
              alt="After"
              style={
                active === "swipe"
                  ? { clipPath: `inset(0 0 0 ${amount}%)` }
                  : active === "onion"
                    ? { opacity: amount / 100 }
                    : undefined
              }
            />
            {active === "swipe" && <div className="edge" style={{ left: amount + "%" }} />}
          </div>
          {active !== "difference" && (
            <input
              type="range"
              aria-label={active === "swipe" ? "Position" : "Opacity of the new picture"}
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          )}
        </>
      )}
    </div>
  );
}
