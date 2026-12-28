interface Props {
  label: string;
  title?: string;
  className?: string;
  checked: boolean;
  mixed?: boolean;
  disabled?: boolean;
  /** Reached with Tab. In a list the row has the keyboard instead. */
  focusable?: boolean;
  onChange: () => void;
}

export default function Check({ label, title, className, checked, mixed, disabled, focusable, onChange }: Props) {
  return (
    <input
      type="checkbox"
      className={className}
      aria-label={label}
      title={title}
      tabIndex={focusable ? 0 : -1}
      ref={(el) => {
        if (el) el.indeterminate = !!mixed;
      }}
      checked={!!checked}
      // Fading the box on every refresh would flicker, so only its behaviour changes.
      aria-disabled={disabled || undefined}
      onChange={() => !disabled && onChange()}
    />
  );
}
