import { useEffect, useState } from "react";
import { X } from "lucide-react";

// Keeps showing the last message while it fades out.
export default function Notice({ notice, dismiss }) {
  const [shown, setShown] = useState(notice);
  if (notice && notice !== shown) setShown(notice);
  const leaving = !notice;
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setShown(null), 120);
    return () => clearTimeout(timer);
  }, [leaving]);
  if (!shown) return null;
  return (
    <div className={"notice" + (leaving ? " leaving" : "")} inert={leaving} role={shown.error ? "alert" : "status"}>
      <span>{shown.text}</span>
      {shown.action && (
        <button
          className="link"
          onClick={() => {
            dismiss();
            shown.action.run();
          }}
        >
          {shown.action.label}
        </button>
      )}
      <button className="icon" aria-label="Dismiss" onClick={dismiss}>
        <X />
      </button>
    </div>
  );
}
