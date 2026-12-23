import { createContext, type KeyboardEvent, type SyntheticEvent } from "react";

// A dialog that was closed stays for a moment, so it can fade out.
// closing: it is on its way out. gone: call this once it left.
// swap: it replaces another dialog, so the page behind stays dimmed.
// over: it lies on top of another dialog and dims that one, too.
export const Presence = createContext<{ closing?: boolean; gone?: () => void; swap?: boolean; over?: boolean }>({});

// While something fades out, the focus can still be inside for a moment. A quick Enter after Escape
// must not press its buttons then. Shortcuts keep working.
const ignore = (e: SyntheticEvent) => {
  e.preventDefault();
  e.stopPropagation();
};
const ignoreKeys = (e: KeyboardEvent) => (e.key === "Enter" || e.key === " ") && ignore(e);
const deaf = { onKeyDownCapture: ignoreKeys, onKeyUpCapture: ignoreKeys, onClickCapture: ignore, onSubmitCapture: ignore };
export const deafWhen = (closing: boolean | undefined) => (closing ? deaf : null);
