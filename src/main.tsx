import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { client } from "./data/client";
import Boundary from "./app/Boundary";
import Desktop, { Sample } from "./app/Desktop";
import { problem } from "./data/repo";
import { startSettings } from "./data/settings";

if (isTauri() && navigator.platform.startsWith("Mac"))
  document.documentElement.classList.add("mac-titlebar");

const root = createRoot(document.getElementById("root")!);
if (isTauri()) {
  const report = (text: string) => void client.git("report", { text }).catch(() => {});
  window.addEventListener("error", ({ error, message }) => {
    // Browsers say this when a layout needs a second look. Nothing is wrong then.
    if (!message.startsWith("ResizeObserver")) report(String(error?.stack ?? message));
  });
  window.addEventListener("unhandledrejection", ({ reason }) => report(String(reason?.stack ?? reason)));
  client.load().then(
    (loaded) => {
      startSettings(loaded.settings, (settings) => client.git("saveSettings", { settings }).catch(() => {}));
      root.render(
        <Boundary report={report}>
          <Desktop client={client} loaded={loaded} />
        </Boundary>,
      );
    },
    (error) => root.render(<Desktop client={client} loadError={problem(error).text} />),
  );
} else {
  root.render(<Sample />);
}
