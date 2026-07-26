export function BarChart({ data, highlightLast = false }: { data: { label: string; value: number }[]; highlightLast?: boolean }) {
  const max = Math.max(...data.map((item) => item.value), 1);
  return <div className="bar-chart" role="img" aria-label="Daily spend bar chart">{data.map((item, index) => <div className="bar-column" key={item.label}><div className={`bar${highlightLast && index === data.length - 1 ? " highlighted" : ""}`} style={{ height: `${Math.max(5, (item.value / max) * 100)}%` }} title={`${item.label}: $${item.value.toFixed(2)}`} /><span>{index % 3 === 0 || index === data.length - 1 ? item.label.replace(" Jul", "") : ""}</span></div>)}</div>;
}

export function BreakdownBars({ data, currency = true }: { data: { label: string; value: number; color?: string }[]; currency?: boolean }) {
  if (!data.length) return <div className="empty-state"><strong>No connected data</strong><p>Values will appear after qualifying records are received.</p></div>;
  const max = Math.max(...data.map((item) => item.value), 1);
  return <div className="breakdown-bars">{data.map((item) => <div className="breakdown-row" key={item.label}><div className="breakdown-label"><span>{item.label}</span><strong>{currency ? `$${item.value.toFixed(2)}` : `${item.value}%`}</strong></div><div className="track"><span style={{ width: `${Math.max(3, (item.value / max) * 100)}%`, background: item.color }} /></div></div>)}</div>;
}

export function Donut({ value, total, label }: { value: number; total: number; label: string }) {
  const percent = Math.min(100, Math.round((value / total) * 100));
  return <div className="donut-wrap"><div className="donut" style={{ background: `conic-gradient(var(--accent) ${percent}%, #e9ece8 0)` }}><div><strong>{percent}%</strong><span>{label}</span></div></div><div className="donut-legend"><span>Spent <strong>${value.toFixed(2)}</strong></span><span>Remaining <strong>${Math.max(0, total - value).toFixed(2)}</strong></span></div></div>;
}
