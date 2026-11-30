"use client";

import { useState, type ReactNode } from "react";

/**
 * A table row that shows its key cells and keeps the rest (long notes, editing) behind a toggle,
 * so a long register can be scanned without every row taking its full height.
 */
export function ExpandableRow({ cells, detail, colSpan, label, defaultOpen = false }: {
  cells: ReactNode;
  detail: ReactNode;
  colSpan: number;
  label: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <>
      <tr className="align-top">
        {cells}
        <td className="py-3 pl-1 text-right">
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} details for ${label}`}
            onClick={() => setOpen((value) => !value)}
            className="rounded px-2 py-1 text-xs text-brand-ink hover:bg-subtle"
          >
            {open ? "Hide" : "Details"}
          </button>
        </td>
      </tr>
      {open ? (
        <tr className="bg-subtle/40">
          <td colSpan={colSpan} className="px-3 pb-3 pt-1">{detail}</td>
        </tr>
      ) : null}
    </>
  );
}
