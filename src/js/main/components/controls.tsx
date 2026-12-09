import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronIcon } from "./icons";

export interface Option<T extends string> {
  value: T;
  label: string;
  hint?: string;
  icon?: ReactNode;
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div className={className ? `segmented ${className}` : "segmented"} role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          role="tab"
          aria-selected={option.value === value}
          className={[
            "segment",
            option.value === value ? "is-active" : "",
            option.icon ? "has-icon" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onClick={() => onChange(option.value)}
          title={option.hint ?? option.label}
        >
          {option.icon}
          <span className="segment-label">{option.label}</span>
        </button>
      ))}
    </div>
  );
}

/** Collapsible group for settings most people never touch. */
export const Disclosure = ({
  label,
  children,
  defaultOpen = false,
}: {
  label: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={open ? "disclosure is-open" : "disclosure"}>
      <button
        type="button"
        className="disclosure-head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronIcon size={12} className="icon disclosure-chevron" />
        {label}
      </button>
      {open && <div className="disclosure-body">{children}</div>}
    </section>
  );
};

export function RadioGroup<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: Option<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="radio-group">
      {options.map((option) => (
        <label
          key={option.value}
          className={option.value === value ? "radio is-active" : "radio"}
        >
          <input
            type="radio"
            name={name}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span className="radio-dot" />
          <span className="radio-label">
            {option.label}
            {option.hint && <em>{option.hint}</em>}
          </span>
        </label>
      ))}
    </div>
  );
}

export const Checkbox = ({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
}) => (
  <label className={checked ? "checkbox is-active" : "checkbox"}>
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
    <span className="checkbox-box" />
    <span className="checkbox-label">
      {label}
      {hint && <em>{hint}</em>}
    </span>
  </label>
);

export const Toggle = ({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
}) => (
  <label className={checked ? "toggle is-active" : "toggle"}>
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
    />
    <span className="toggle-track">
      <span className="toggle-thumb" />
    </span>
    {label && <span className="toggle-label">{label}</span>}
  </label>
);

export const Slider = ({
  min,
  max,
  step = 1,
  value,
  onChange,
  className,
}: {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  className?: string;
}) => {
  const progress = ((value - min) / (max - min)) * 100;
  return (
    <input
      className={className ? `slider ${className}` : "slider"}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ "--progress": `${progress}%` } as React.CSSProperties}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  );
};

/**
 * Numeric input that keeps a text draft while typing (so the field can be
 * cleared and retyped) and commits on Enter / blur. Arrow keys still step the
 * value live. The mouse wheel never changes it: scrolling the panel over a
 * focused field used to nudge margins by accident.
 */
export const NumberField = ({
  label,
  value,
  onChange,
  suffix = "ms",
  min = 0,
  max = 100000,
  step = 10,
  disabled,
  title,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  title?: string;
}) => {
  const [draft, setDraft] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const clampValue = (next: number) => Math.min(max, Math.max(min, next));

  const commit = () => {
    if (draft === null) return;
    const next = Number(draft);
    if (draft.trim() !== "" && !Number.isNaN(next)) {
      const clamped = clampValue(next);
      if (clamped !== value) onChange(clamped);
    }
    setDraft(null);
  };

  // A focused number input changes on wheel in Chromium; drop focus instead
  // so the next wheel tick scrolls the panel. Non-passive to cancel this one.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onWheel = (event: WheelEvent) => {
      if (document.activeElement !== input) return;
      event.preventDefault();
      input.blur();
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    return () => input.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <label
      className={disabled ? "number-field is-disabled" : "number-field"}
      title={title}
    >
      {label && <span className="number-field-label">{label}</span>}
      <span className="number-field-input">
        <input
          ref={inputRef}
          type="number"
          inputMode="numeric"
          value={draft ?? String(value)}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              commit();
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              setDraft(null);
              event.currentTarget.blur();
            } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              const base = draft !== null && draft.trim() !== "" ? Number(draft) : value;
              const delta = (event.key === "ArrowUp" ? 1 : -1) * step * (event.shiftKey ? 10 : 1);
              setDraft(null);
              onChange(clampValue((Number.isNaN(base) ? value : base) + delta));
            }
          }}
        />
        <span className="suffix">{suffix}</span>
      </span>
    </label>
  );
};

export const Chip = ({
  active,
  onClick,
  children,
  title,
}: {
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  title?: string;
}) => (
  <button
    className={active ? "chip is-active" : "chip"}
    onClick={onClick}
    title={title}
  >
    {children}
  </button>
);

export const Field = ({
  label,
  action,
  children,
  hint,
}: {
  label: string;
  action?: ReactNode;
  children: ReactNode;
  hint?: string;
}) => (
  <section className="field">
    <div className="field-head">
      <h2>{label}</h2>
      {action}
    </div>
    {hint && <p className="field-hint">{hint}</p>}
    {children}
  </section>
);
