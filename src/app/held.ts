import { useEffect, useState } from "react";
import { commandKey } from "./commands";

/** Holding Command, or Ctrl elsewhere, shows which number opens which repository. */
export function useHeldKey() {
  const [showKeys, setShowKeys] = useState(false);
  useEffect(() => {
    let delay: ReturnType<typeof setTimeout>;
    function hide() {
      clearTimeout(delay);
      setShowKeys(false);
    }
    function down(e: KeyboardEvent) {
      // Option belongs to the same shortcut.
      if (e.key === "Alt" && (e.metaKey || e.ctrlKey)) return;
      hide();
      if (e.key === commandKey && !e.repeat)
        delay = setTimeout(() => setShowKeys(true), 300);
    }
    document.addEventListener("keydown", down, true);
    document.addEventListener("keyup", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      hide();
      document.removeEventListener("keydown", down, true);
      document.removeEventListener("keyup", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);
  return showKeys;
}
