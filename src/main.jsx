import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { client } from "./desktop/client";
import Desktop from "./desktop/Desktop";
import App from "./App";
import "./editor.css";

if (isTauri() && navigator.platform.startsWith("Mac"))
  document.documentElement.classList.add("mac-titlebar");

const root = createRoot(document.getElementById("root"));
if (isTauri()) {
  client.repositories().then(
    (paths) => root.render(<Desktop paths={paths} />),
    (error) => root.render(<Desktop loadError={String(error)} />),
  );
} else {
  root.render(<App />);
}
