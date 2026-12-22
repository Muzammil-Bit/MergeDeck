import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { client } from "./desktop/client";
import Desktop, { Sample } from "./desktop/Desktop";

if (isTauri() && navigator.platform.startsWith("Mac"))
  document.documentElement.classList.add("mac-titlebar");

const root = createRoot(document.getElementById("root"));
if (isTauri()) {
  client.load().then(
    (loaded) => root.render(<Desktop client={client} loaded={loaded} />),
    (error) => root.render(<Desktop client={client} loadError={String(error)} />),
  );
} else {
  root.render(<Sample />);
}
