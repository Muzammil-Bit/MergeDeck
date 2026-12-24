import { type ReactNode, createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Menu as Base } from "@base-ui/react/menu";
import { Menubar } from "@base-ui/react/menubar";
import icon from "../../src-tauri/icons/32x32.png";
import { type CommandMenu, showKey } from "../app/commands";
import { icons } from "../app/icons";
import { Items } from "../ui/Menu";
import { windows } from "../data/platform";
import type { MenuItems } from "../types";

/** On Windows the app draws the title bar itself, with the menus in it. */
export const drawsTitleBar = isTauri() && windows;

const Slot = createContext<HTMLElement | null>(null);

// The shapes and sizes Windows uses.
const buttons = {
  minimize: "M0 5.5H10",
  maximize: "M.5 .5H9.5V9.5H.5Z",
  restore: "M.5 2.5H7.5V9.5H.5ZM2.5 2.5V.5H9.5V7.5H7.5",
  close: "M.5 .5 9.5 9.5M9.5 .5 .5 9.5",
};
function WindowButton({ name, shape, run }: { name: string; shape: keyof typeof buttons; run: () => Promise<void> }) {
  return (
    <button
      className={"window-button " + shape}
      aria-label={name}
      tabIndex={-1}
      // The focus stays where it was, like with the buttons Windows draws.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => void run()}
    >
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <path d={buttons[shape]} />
      </svg>
    </button>
  );
}

/** Goes around everything, so the window can be moved and closed whatever is on screen. */
export function WindowFrame({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const look = () => void getCurrentWindow().isMaximized().then(setMaximized, () => {});
    const resized = () => {
      clearTimeout(timer);
      timer = setTimeout(look, 50);
    };
    look();
    window.addEventListener("resize", resized);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", resized);
    };
  }, []);
  return (
    <div className="window">
      <header className="titlebar" data-tauri-drag-region="">
        <img src={icon} alt="" draggable={false} />
        <div ref={setSlot} />
        <WindowButton name="Minimize" shape="minimize" run={() => getCurrentWindow().minimize()} />
        <WindowButton
          name={maximized ? "Restore" : "Maximize"}
          shape={maximized ? "restore" : "maximize"}
          run={() => getCurrentWindow().toggleMaximize()}
        />
        <WindowButton name="Close" shape="close" run={() => getCurrentWindow().close()} />
      </header>
      <div className="window-body">
        <Slot value={slot}>{children}</Slot>
      </div>
    </div>
  );
}

// What the native menu does by itself elsewhere.
const roles: Record<string, { text: string; key?: string }> = {
  undo: { text: "Undo", key: "Z" },
  redo: { text: "Redo", key: "Y" },
  cut: { text: "Cut", key: "X" },
  copy: { text: "Copy", key: "C" },
  paste: { text: "Paste", key: "V" },
  selectAll: { text: "Select All", key: "A" },
  quit: { text: "Exit" },
};
async function perform(role: string) {
  const { key } = roles[role];
  if (!key) return getCurrentWindow().close();
  // Lists have their own answer to some of these keys.
  const press = new KeyboardEvent("keydown", { key: key.toLowerCase(), ctrlKey: true, bubbles: true, cancelable: true });
  if (!(document.activeElement ?? document.body).dispatchEvent(press)) return;
  // Pages may not paste by command, but they may read the text and type it. Typing keeps undo working.
  if (role !== "paste") document.execCommand(role);
  else document.execCommand("insertText", false, await navigator.clipboard.readText());
}

interface BarProps {
  menus: CommandMenu[];
  run: (id: string) => void;
  disabled: boolean;
}

function Bar({ menus, run, disabled }: BarProps) {
  const bar = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  // Where the focus was. Menus act on that, and give it back.
  const before = useRef<HTMLElement | null>(null);
  // What closed the last menu decides where the focus goes.
  const keep = useRef(false);
  const remember = () => {
    const now = document.activeElement;
    if (now instanceof HTMLElement && !now.closest(".titlebar, .menubar-menu")) before.current = now;
  };

  const giveBack = () => {
    const { current: to } = before;
    if (to?.isConnected && to !== document.body) to.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  };

  // Alt on its own goes to the menus and back, and so does F10.
  useEffect(() => {
    if (disabled) return;
    let alone = false;
    const toggle = () => {
      if (bar.current!.contains(document.activeElement)) return giveBack();
      remember();
      bar.current!.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    };
    const other = () => void (alone = false);
    function down(e: KeyboardEvent) {
      const plain = !e.ctrlKey && !e.shiftKey && !e.metaKey;
      alone = e.key === "Alt" && plain && (alone || !e.repeat);
      if (e.key !== "F10" || !plain || e.altKey) return;
      e.preventDefault();
      toggle();
    }
    function up(e: KeyboardEvent) {
      if (e.key !== "Alt" || !alone) return;
      alone = false;
      e.preventDefault();
      toggle();
    }
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("pointerdown", other, true);
    window.addEventListener("blur", other);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("pointerdown", other, true);
      window.removeEventListener("blur", other);
    };
  }, [disabled]);

  const choose = (action: () => unknown) => () => {
    keep.current = true;
    giveBack();
    action();
  };
  const itemsOf = (menu: CommandMenu): MenuItems =>
    menu.items.map((item) => {
      if (!item) return null;
      if ("role" in item) {
        const { text, key } = roles[item.role];
        return { text, icon: icons[item.role] ?? null, keys: key && showKey("CmdOrCtrl+" + key), run: choose(() => void perform(item.role).catch(() => {})) };
      }
      const { id, text, key, off, checked } = item;
      return { text, icon: icons[id] ?? null, keys: key ? showKey(key) : undefined, off, checked, run: choose(() => run(id)) };
    });

  return (
    <Menubar
      ref={bar}
      className="menubar"
      aria-label="Menus"
      disabled={disabled}
      onPointerDownCapture={remember}
      onKeyDown={(e) => e.key === "Escape" && !open && giveBack()}
    >
      {menus.map((menu) => (
        <Base.Root
          key={menu.text}
          open={open === menu.text}
          onOpenChange={(next, { reason }) => {
            // Another menu takes over, or the click already gave the focus to something else.
            keep.current = !next && /sibling-open|list-navigation|trigger-hover|outside-press|focus-out/.test(reason);
            setOpen((now) => (next ? menu.text : now === menu.text ? null : now));
          }}
        >
          <Base.Trigger>{menu.text}</Base.Trigger>
          <Base.Portal>
            <Base.Positioner className="positioner top" align="start" sideOffset={4} collisionPadding={6}>
              <Base.Popup
                className="popup menu floating menubar-menu"
                finalFocus={() => {
                  if (!keep.current) giveBack();
                  return false;
                }}
              >
                <Items items={itemsOf(menu)} />
              </Base.Popup>
            </Base.Positioner>
          </Base.Portal>
        </Base.Root>
      ))}
    </Menubar>
  );
}

/** The menus of the app, in the title bar. Shows nothing where the system has a menu bar. */
export function MenuBar(props: BarProps) {
  const slot = useContext(Slot);
  return slot && createPortal(<Bar {...props} />, slot);
}
