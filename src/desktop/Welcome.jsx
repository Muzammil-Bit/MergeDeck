import { useEffect, useState } from "react";
import { ArrowRight, FolderOpen, PanelsTopLeft } from "lucide-react";

function BranchMark() {
  return (
    <svg
      className="branch-mark"
      viewBox="0 0 560 134"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="gold" x1="0" y1="0" x2="0.8" y2="1">
          <stop stopColor="#ffe5a6" />
          <stop offset="1" stopColor="#ed9f42" />
        </linearGradient>
        <linearGradient
          id="track"
          gradientUnits="userSpaceOnUse"
          x1="0"
          x2="560"
          y1="0"
          y2="0"
        >
          <stop stopColor="#eeb35f" stopOpacity="0" />
          <stop offset=".42" stopColor="#eeb35f" />
          <stop offset=".58" stopColor="#eeb35f" />
          <stop offset="1" stopColor="#eeb35f" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke="url(#track)" strokeWidth="1.5">
        <path d="M0 67H231 M329 67H560" />
        <path
          d="M0 30H116C151 30 141 67 180 67 M380 67C419 67 409 104 444 104H560"
          opacity=".65"
        />
        <path
          d="M0 104H78C113 104 103 67 142 67 M418 67C457 67 447 30 482 30H560"
          opacity=".36"
        />
      </g>
      {[
        [77, 67],
        [116, 30],
        [180, 67],
        [380, 67],
        [444, 104],
        [483, 67],
      ].map(([x, y], i) => (
        <circle
          key={x}
          cx={x}
          cy={y}
          r={i === 2 || i === 3 ? 4.5 : 3.5}
          fill="#181a1e"
          stroke="#eeb35f"
          strokeOpacity={[0.35, 0.55, 0.92, 0.92, 0.55, 0.35][i]}
          strokeWidth="1.7"
        />
      ))}
      <g
        stroke="url(#gold)"
        strokeWidth="4"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path
          d="M244 51 280 33 316 51 280 69Z"
          fill="#eeb35f"
          fillOpacity=".12"
        />
        <path d="m244 67 36 18 36-18M244 83l36 18 36-18" />
      </g>
    </svg>
  );
}

export default function Welcome({ onOpen, onSample, loadError }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(loadError);
  const mac = navigator.platform.startsWith("Mac");
  async function open() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onOpen();
    } catch (e) {
      const reason = String(e);
      setError(
        reason.startsWith("Git rev-parse failed")
          ? "Choose a folder inside an existing Git repository."
          : reason,
      );
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    function shortcut(e) {
      if (
        (mac ? e.metaKey : e.ctrlKey) &&
        e.key.toLowerCase() === "o" &&
        !e.altKey &&
        !e.shiftKey &&
        !e.repeat
      ) {
        e.preventDefault();
        if (!loadError) open();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  return (
    <main className="study editor welcome">
      <div className="welcome-drag" data-tauri-drag-region="" />
      <BranchMark />
      <h1>Welcome to Relay</h1>
      <p>
        Open a local Git repository to review changes, stage individual hunks,
        and commit.
      </p>
      <div className="welcome-actions">
        {loadError ? (
          <button className="primary" onClick={() => window.location.reload()}>
            Retry loading repositories
          </button>
        ) : (
          <button
            className="primary"
            disabled={busy}
            onClick={open}
            aria-keyshortcuts={mac ? "Meta+O" : "Control+O"}
          >
            <FolderOpen /> {busy ? "Choosing a folder…" : "Open repository"}
            <kbd>{mac ? "⌘ O" : "Ctrl O"}</kbd>
          </button>
        )}
        <button className="sample" onClick={onSample} disabled={busy}>
          <PanelsTopLeft /> Explore a sample workspace <ArrowRight />
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
      <small>Sample changes stay in Relay and won’t affect your files.</small>
    </main>
  );
}
