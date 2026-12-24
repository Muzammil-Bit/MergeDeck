import { useEffect, useState } from "react";
import { Loading } from "../ui/Steady";
import { problem } from "../data/repo";
import { keysOf } from "../data/keys";
import type { Client } from "../types";

/** A picture in the working folder, or in the commit `at`. */
interface Source {
  at: string | null;
  file: string;
}
/** Either side is false when the picture is not there. */
export interface Pictures {
  before: Source | false;
  after: Source | false;
}
interface Loaded {
  url?: string;
  size?: number;
  error?: string;
}

const types: Record<string, string> = {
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
const typeOf = (name: string): string | undefined => types[name.slice(name.lastIndexOf(".") + 1).toLowerCase()];
export const isPicture = (name: string) => !!typeOf(name);

function usePicture(client: Client, id: number, source: Source | false, generation: number) {
  const picture = source || null;
  const [state, setState] = useState<Loaded>({});
  useEffect(() => {
    if (!picture) return setState({});
    let url: string | undefined;
    let active = true;
    client.content?.(id, picture.at, picture.file).then(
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

type Mode = "side" | "swipe" | "onion" | "difference";
const modes: Record<Mode, string> = { side: "Side by side", swipe: "Swipe", onion: "Onion skin", difference: "Difference" };

export default function ImageDiff({
  client,
  id,
  pictures,
  generation,
}: {
  client: Client;
  id: number;
  pictures: Pictures;
  generation: number;
}) {
  const before = usePicture(client, id, pictures.before, generation);
  const after = usePicture(client, id, pictures.after, generation);
  const [mode, setMode] = useState<Mode>("side");
  const [amount, setAmount] = useState(50);
  const [shape, setShape] = useState<Record<string, string>>({});
  const both = before.url && after.url;
  const show = (picture: Loaded, label: string, key: string) =>
    picture.url ? (
      <figure key={key}>
        <img
          src={picture.url}
          alt={label}
          decoding="sync"
          onLoad={(e) => {
            const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
            setShape((s) => ({ ...s, [key]: `${width} × ${height}` }));
          }}
        />
        <figcaption>
          {label} {shape[key]}
          {!!picture.size && ` · ${Math.max(1, Math.round(picture.size / 1024)).toLocaleString()} KB`}
        </figcaption>
      </figure>
    ) : picture.error ? (
      <p key={key}>{picture.error}</p>
    ) : null;
  const active = both ? mode : "side";
  const read = (picture: Loaded, source: Source | false) => !source || !client.content || picture.url || picture.error;
  if (!read(before, pictures.before) || !read(after, pictures.after)) return <Loading />;
  return (
    <div className="pictures">
      {both && (
        <div className="modes" role="tablist" aria-label="Compare pictures">
          {keysOf(modes).map((key) => (
            <button key={key} role="tab" aria-selected={mode === key} onClick={() => setMode(key)}>
              {modes[key]}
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
