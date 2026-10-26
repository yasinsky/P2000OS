"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function Modal({ open, onClose, onRequestClose, title, children, footer, wide = false }: {
  open: boolean;
  onClose: () => void;
  /** Guarded dialogs: Esc and × ask this instead of closing, and a click on the backdrop does nothing. */
  onRequestClose?: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(event) => { event.preventDefault(); (onRequestClose ?? onClose)(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          (onRequestClose ?? onClose)();
        }
      }}
      onClick={(event) => { if (event.target === ref.current && !onRequestClose) onClose(); }}
      aria-label={title}
      className={`m-auto w-full rounded-2xl bg-surface p-0 text-ink shadow-xl backdrop:bg-black/30 ${wide ? "max-w-4xl" : "max-w-lg"}`}
    >
      <div className="flex items-center justify-between border-b border-line px-6 py-4">
        <h2 className="text-xl font-medium">{title}</h2>
        <button type="button" onClick={onRequestClose ?? onClose} aria-label="Close" className="rounded-full px-2 text-ink-muted hover:bg-subtle">×</button>
      </div>
      <div className="px-6 py-4">{children}</div>
      {footer ? <div className="flex justify-end gap-2 border-t border-line px-6 py-3">{footer}</div> : null}
    </dialog>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: {
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full gap-4 overflow-x-auto border-b border-line">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          aria-pressed={tab.id === value}
          onClick={() => onChange(tab.id)}
          className={`shrink-0 border-b-2 px-1 pb-2 text-sm focus-visible:outline-2 focus-visible:outline-brand ${tab.id === value ? "border-brand font-medium text-ink" : "border-transparent text-ink-muted hover:text-ink"}`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 rounded-full transition-colors ${checked ? "bg-brand" : "bg-line-strong"}`}
    >
      <span className={`absolute left-0.5 top-0.5 size-4 rounded-full bg-white transition-transform ${checked ? "translate-x-4" : ""}`} />
    </button>
  );
}

export function SegmentedControl<T extends string>({ options, value, onChange, label }: {
  options: { id: T; label: string }[];
  value: T | null;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full flex-wrap rounded-full bg-subtle p-1">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={option.id === value}
          tabIndex={option.id === (value ?? options[0]?.id) ? 0 : -1}
          onKeyDown={(event) => {
            const index = options.findIndex((item) => item.id === option.id);
            const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1
              : event.key === "ArrowRight" || event.key === "ArrowDown" ? (index + 1) % options.length
              : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index - 1 + options.length) % options.length : null;
            if (next === null) return;
            event.preventDefault();
            event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
            onChange(options[next].id);
          }}
          onClick={() => onChange(option.id)}
          className={`rounded-full px-3 py-1 text-sm focus-visible:outline-2 focus-visible:outline-brand ${option.id === value ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function ToggleChipRow({ label, options, selected, onToggle }: {
  label: string;
  options: string[];
  selected: string[];
  onToggle: (option: string) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-ink-muted">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const on = selected.includes(option);
          return (
            <button
              key={option}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(option)}
              className={`rounded-full px-3 py-1 text-xs ${on ? "bg-brand-tint font-medium text-brand-ink" : "bg-subtle text-ink-muted hover:text-ink"}`}
            >
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Select({ label, value, onChange, options }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-ink-muted">{label}</label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 rounded-md border border-line-strong bg-surface px-2 text-sm text-ink"
      >
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function Label({ children, onRemove }: { children: ReactNode; onRemove?: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded bg-subtle px-1.5 py-0.5 text-xs text-ink-muted">
      {children}
      {onRemove ? <button type="button" onClick={onRemove} aria-label="Remove label" className="hover:text-ink">×</button> : null}
    </span>
  );
}
