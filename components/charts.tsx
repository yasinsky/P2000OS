export function BarChart({ data, highlightLast = false }: { data: { label: string; value: number }[]; highlightLast?: boolean }) {
  const max = Math.max(...data.map((item) => item.value), 1);
  return <div className="bar-chart" role="img" aria-label="Daily spend bar chart">{data.map((item, index) => <div className="bar-column" key={item.label}><div className={`bar${highlightLast && index === data.length - 1 ? " highlighted" : ""}`} style={{ height: `${Math.max(5, (item.value / max) * 100)}%` }} title={`${item.label}: $${item.value.toFixed(2)}`} /><span>{index % 3 === 0 || index === data.length - 1 ? item.label.replace(" Jul", "") : ""}</span></div>)}</div>;
}

type BreakdownItem = {
  id?: string;
  label: string;
  detail?: string;
  value: number;
  color?: string;
};

function formatCurrency(value: number) {
  if (value === 0) return "$0.00";
  if (Math.abs(value) < 0.01) return `$${value.toFixed(4)}`;
  if (Math.abs(value) < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

export function BreakdownBars({ data, currency = true, showBars = true }: { data: BreakdownItem[]; currency?: boolean; showBars?: boolean }) {
  if (!data.length) return <div className="empty-state"><strong>No connected data</strong><p>Values will appear after qualifying records are received.</p></div>;
  const max = Math.max(...data.map((item) => item.value), 0);
  return <div className={`breakdown-bars${showBars ? "" : " without-bars"}`}>{data.map((item) => <div className="breakdown-row" key={item.id ?? item.label}><div className="breakdown-label"><div className="breakdown-copy"><span>{item.label}</span>{item.detail ? <small>{item.detail}</small> : null}</div><strong>{currency ? formatCurrency(item.value) : `${item.value}%`}</strong></div>{showBars ? <div className="track"><span style={{ width: max === 0 ? "0" : `${Math.max(3, (item.value / max) * 100)}%`, background: item.color }} /></div> : null}</div>)}</div>;
}

export function Donut({ value, total, label }: { value: number; total: number; label: string }) {
  const percent = Math.min(100, Math.round((value / total) * 100));
  return <div className="donut-wrap"><div className="donut" style={{ background: `conic-gradient(var(--accent) ${percent}%, #e9ece8 0)` }}><div><strong>{percent}%</strong><span>{label}</span></div></div><div className="donut-legend"><span>Spent <strong>${value.toFixed(2)}</strong></span><span>Remaining <strong>${Math.max(0, total - value).toFixed(2)}</strong></span></div></div>;
}
