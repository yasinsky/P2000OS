import { barPercent } from "../../lib/dashboard-format";
import type { ReactNode } from "react";

// Single-series, single-hue marks: the series colour is the brand token, the
// title names the series (no legend needed), and values stay in text ink.

export function BarList({ rows, format }: { rows: { id?: string; label: string; detail?: string; value: number }[]; format: (value: number) => string }) {
  const max = Math.max(0, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.id ?? row.label} title={`${row.label}: ${format(row.value)}`}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink">{row.label}</span>
            <span className="shrink-0 tabular-nums text-ink-muted">{format(row.value)}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-subtle">
            <div className="h-1.5 rounded-r-full rounded-l-sm bg-brand" style={{ width: `${barPercent(row.value, max)}%` }} />
          </div>
          {row.detail ? <p className="mt-0.5 text-xs text-ink-muted">{row.detail}</p> : null}
          {row.id ? <details className="mt-1 text-xs text-ink-muted"><summary className="w-fit cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-brand">Technical details</summary><p className="[overflow-wrap:anywhere]">Workflow ID: {row.id}</p></details> : null}
        </li>
      ))}
    </ul>
  );
}

/** Width of one day's column; the chart scrolls sideways instead of squeezing long ranges. */
const COLUMN_WIDTH_PX = 48;

export function ColumnChart({ points, format, label }: { points: { label: string; date?: string; value: number }[]; format: (value: number) => string; label: string }) {
  const max = Math.max(0, ...points.map((point) => point.value));
  return (
    <figure aria-label={label} className="min-w-0">
      {points.length ? (
        <div role="region" aria-label={`${label}, scrolls sideways; every value is also in the table below`} tabIndex={0} className="overflow-x-auto rounded pb-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          <div aria-hidden="true" className="flex items-end gap-1" style={{ minWidth: points.length * COLUMN_WIDTH_PX }}>
            {points.map((point) => (
              <div key={point.date ?? point.label} className="flex min-w-0 flex-1 flex-col items-center" title={`${point.date ?? point.label}: ${format(point.value)}`}>
                <span className="mb-1 text-[11px] tabular-nums leading-none text-ink">{format(point.value)}</span>
                <div className="flex h-32 w-full items-end">
                  <div className="w-full rounded-t-sm bg-brand" style={{ height: `${barPercent(point.value, max)}%`, minHeight: point.value > 0 ? 2 : 0 }} />
                </div>
                <span className="mt-1 whitespace-nowrap text-[11px] leading-none text-ink-muted">{point.label}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <details className="mt-4">
        <summary className="w-fit cursor-pointer rounded text-sm font-medium text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">View all values as a table</summary>
        <div role="region" aria-label={`${label} data`} tabIndex={0} className="relative mt-2 max-h-80 overflow-auto rounded focus-visible:outline-2 focus-visible:outline-brand">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{label} · all dates and values</caption>
            <thead><tr><th scope="col" className="py-2 pr-4 font-medium">Date</th><th scope="col" className="py-2 text-right font-medium">Amount</th></tr></thead>
            <tbody>{points.map((point) => <tr key={point.date ?? point.label} className="border-t border-line"><th scope="row" className="py-2 pr-4 font-normal">{point.date ? <time dateTime={point.date}>{point.date}</time> : point.label}</th><td className="py-2 text-right tabular-nums">{format(point.value)}</td></tr>)}</tbody>
          </table>
          {!points.length ? <p className="py-2 text-sm text-ink-muted">No values in this period.</p> : null}
        </div>
      </details>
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
