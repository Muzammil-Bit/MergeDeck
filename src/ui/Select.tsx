import { Select as Base } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";

/**
 * Picks one of a few values. Drawn by the app, since the system's own list looks out of place on Windows.
 * Its label needs the ID `id + "-label"` and no `htmlFor`, or a click on the label would open the list.
 */
export default function Select<T extends string | number>({
  id,
  value,
  options,
  onChange,
  align = "start",
}: {
  id: string;
  value: T;
  /** `font` draws the label in that font family. */
  options: { value: T; label: string; font?: string }[];
  onChange: (value: T) => void;
  align?: "start" | "end";
}) {
  const chosen = options.find((o) => o.value === value);
  return (
    <Base.Root value={value} highlightItemOnHover={false} onValueChange={(next) => next !== null && onChange(next)}>
      <Base.Trigger id={id} aria-labelledby={id + "-label"} className="select">
        <span style={{ fontFamily: chosen?.font }}>{chosen?.label}</span>
        <ChevronDown />
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner className="positioner top" align={align} sideOffset={4} collisionPadding={6} alignItemWithTrigger={false}>
          <Base.Popup className="popup menu floating picker">
            {options.map((o) => (
              <Base.Item key={o.value} value={o.value} className="option">
                <Base.ItemText style={{ fontFamily: o.font }}>{o.label}</Base.ItemText>
                <Base.ItemIndicator className="chosen">
                  <Check />
                </Base.ItemIndicator>
              </Base.Item>
            ))}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
