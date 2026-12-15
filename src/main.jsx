import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import Desktop from "./desktop/Desktop";
import App from "./App";
import "./editor.css";

if (isTauri() && navigator.platform.startsWith("Mac"))
  document.documentElement.classList.add("mac-titlebar");

createRoot(document.getElementById("root")).render(
  isTauri() ? <Desktop /> : <App />,
);
