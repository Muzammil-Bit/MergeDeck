import { Menu as Base } from "@base-ui/react/menu";
import { Check, ChevronRight } from "lucide-react";
import { deafWhen } from "./presence";
import type { MouseEvent, ReactNode } from "react";
import type { MenuItems } from "../types";

/** A menu on screen, or one that is fading out. */
export interface OpenedMenu {
  key: number;
  open: boolean;
  items: MenuItems;
  align: "start" | "end";
  anchor: Element | { getBoundingClientRect: () => Omit<DOMRect, "toJSON"> };
}

export function Items({ items }: { items: MenuItems }): ReactNode {
  return items.map((item, i) => {
    if (!item) return i > 0 && items[i - 1] && i < items.length - 1 && <hr key={i} />;
    if (item.items)
      return (
        <Base.SubmenuRoot key={i}>
          <Base.SubmenuTrigger className="option" disabled={item.off}>
            {item.text}
            {item.hint && <small>{item.hint}</small>}
            <ChevronRight />
          </Base.SubmenuTrigger>
          <Base.Portal>
            <Base.Positioner className="positioner" sideOffset={2} alignOffset={-5}>
              <Base.Popup className="popup menu floating">
                <Items items={item.items} />
              </Base.Popup>
            </Base.Positioner>
          </Base.Portal>
        </Base.SubmenuRoot>
      );
    return (
      <Base.Item key={i} className={"option" + (item.danger ? " danger" : "")} disabled={item.off} onClick={item.run}>
        {item.icon !== undefined && <span className="row-icon">{item.icon && <item.icon />}</span>}
        {item.text}
        {item.checked && <Check />}
        {item.keys && <kbd>{item.keys}</kbd>}
      </Base.Item>
    );
  });
}

// One menu for the whole app. It opens at the pointer, or below the button that asked for it.
export default function Menu({ menu, close }: { menu: OpenedMenu | null; close: () => void }) {
  if (!menu) return null;
  return (
    <Base.Root key={menu.key} open={menu.open} onOpenChange={(open) => !open && close()}>
      <Base.Portal>
        <Base.Positioner
          className="positioner top"
          anchor={menu.anchor}
          align={menu.align}
          sideOffset={menu.align === "end" ? 4 : 0}
          collisionPadding={6}
        >
          <Base.Popup className="popup menu floating" data-context-menu="" {...deafWhen(!menu.open)}>
            <Items items={menu.items.filter((item) => item !== false)} />
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

export function menuAt(event: MouseEvent<HTMLElement>, items: MenuItems): OpenedMenu {
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget;
  const pointer = event.type === "contextmenu";
  const rect = { x: event.clientX, y: event.clientY, left: event.clientX, top: event.clientY, right: event.clientX, bottom: event.clientY, width: 0, height: 0 };
  return {
    key: performance.now(),
    open: true,
    items,
    align: pointer ? "start" : "end",
    anchor: pointer ? { getBoundingClientRect: () => rect } : target,
  };
}
