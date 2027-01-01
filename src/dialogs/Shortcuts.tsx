import { Frame } from "./Dialog";
import { flat, repoKey, showKey } from "../app/commands";
import type { ViewProps } from "../types";

export default function Shortcuts({ commands, close }: Pick<ViewProps, "commands" | "close">) {
  const more = [
    ["Open the first to ninth repository", repoKey("1–9")],
    ["Commit from the summary", "CmdOrCtrl+Enter"],
    ["Include the selected files", "Space"],
    ["Discard the selected files", "CmdOrCtrl+Backspace"],
  ];
  return (
    <Frame title="Keyboard shortcuts" close={close} wide>
      <div className="settings shortcuts">
        {commands.map((menu) => {
          const items = flat([menu]).filter((item) => item.key);
          return (
            items.length > 0 && (
              <section key={menu.text}>
                <h3>{menu.text}</h3>
                {items.map((item) => (
                  <p key={item.id}>
                    {item.text.replace("…", "")}
                    <kbd>{showKey(item.key!)}</kbd>
                  </p>
                ))}
              </section>
            )
          );
        })}
        <section>
          <h3>Lists</h3>
          {more.map(([label, key]) => (
            <p key={label}>
              {label}
              <kbd>{showKey(key)}</kbd>
            </p>
          ))}
        </section>
      </div>
      <div className="buttons">
        <button className="primary" onClick={() => close()}>
          <span>Done</span>
        </button>
      </div>
    </Frame>
  );
}
