import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { NoticeAction } from "../types";

export interface Message {
  text: string;
  error: boolean;
  action?: NoticeAction | false | null;
}

// Keeps showing the last message while it fades out.
export default function Notice({ notice, dismiss }: { notice: Message | null; dismiss: () => void }) {
  const [shown, setShown] = useState(notice);
  if (notice && notice !== shown) setShown(notice);
  const leaving = !notice;
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setShown(null), 120);
    return () => clearTimeout(timer);
  }, [leaving]);
  if (!shown) return null;
  const { action } = shown;
  return (
    <div className={"notice" + (leaving ? " leaving" : "")} inert={leaving} role={shown.error ? "alert" : "status"}>
      <span>{shown.text}</span>
      {action && (
        <button
          className="plain"
          onClick={() => {
            dismiss();
            action.run();
          }}
        >
          {action.label}
        </button>
      )}
      <button className="icon" aria-label="Dismiss" onClick={dismiss}>
        <X />
      </button>
    </div>
  );
}
