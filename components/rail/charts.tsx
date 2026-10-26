import { barPercent } from "../../lib/dashboard-format";
import type { ReactNode } from "react";

// Single-series, single-hue marks: the series colour is the brand token, the
// title names the series (no legend needed), values stay in text ink, and
// every chart has a native <title> tooltip plus a table view next to it.

export function BarList({ rows, format }: { rows: { label: string; detail?: string; value: number }[]; format: (value: number) => string }) {
  const max = Math.max(0, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.label} title={`${row.label}: ${format(row.value)}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink">{row.label}</span>
            <span className="shrink-0 tabular-nums text-ink-muted">{format(row.value)}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-subtle">
            <div className="h-1.5 rounded-r-full rounded-l-sm bg-brand" style={{ width: `${barPercent(row.value, max)}%` }} />
          </div>
          {row.detail ? <p className="mt-0.5 text-xs text-ink-muted">{row.detail}</p> : null}
        </li>
      ))}
    </ul>
  );
}

export function ColumnChart({ points, format, label }: { points: { label: string; value: number }[]; format: (value: number) => string; label: string }) {
  const max = Math.max(0, ...points.map((point) => point.value));
  const labelEvery = Math.max(1, Math.ceil(points.length / 8));
  return (
    <figure aria-label={label}>
      <div className="flex h-40 items-end gap-0.5">
        {points.map((point) => (
          <div key={point.label} className="flex h-full min-w-0 flex-1 items-end" title={`${point.label}: ${format(point.value)}`}>
            <div className="w-full rounded-t-sm bg-brand" style={{ height: `${barPercent(point.value, max)}%`, minHeight: point.value > 0 ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-0.5 text-[10px] text-ink-muted">
        {points.map((point, index) => (
          <span key={point.label} className="min-w-0 flex-1 overflow-visible whitespace-nowrap">{index % labelEvery === 0 ? point.label : ""}</span>
        ))}
      </div>
    </figure>
  );
}

export function DataTable({ columns, rows, empty }: { columns: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="py-4 text-sm text-ink-muted">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs text-ink-muted">
            {columns.map((column, index) => <th key={column} scope="col" className={`py-2 pr-4 font-medium ${index > 0 ? "text-right" : ""}`}>{column}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-t border-line">
              {row.map((cell, index) => <td key={index} className={`py-2 pr-4 ${index > 0 ? "text-right tabular-nums" : "text-ink"}`}>{cell}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
