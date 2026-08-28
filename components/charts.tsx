export function BarChart({
  data,
  highlightLast = false,
  ariaLabel = "Daily spend bar chart",
  formatValue = (value) => `$${value.toFixed(2)}`,
}: {
  data: { label: string; value: number }[];
  highlightLast?: boolean;
  ariaLabel?: string;
  formatValue?: (value: number) => string;
}) {
  const max = Math.max(...data.map((item) => item.value), 1);
  return <div className="bar-chart" role="img" aria-label={ariaLabel}>{data.map((item, index) => <div className="bar-column" key={item.label}><div className={`bar${highlightLast && index === data.length - 1 ? " highlighted" : ""}`} style={{ height: `${Math.max(5, (item.value / max) * 100)}%` }} title={`${item.label}: ${formatValue(item.value)}`} /><span>{index % 3 === 0 || index === data.length - 1 ? item.label.replace(" Jul", "") : ""}</span></div>)}</div>;
}

export function ComparisonBarChart({
  current,
  comparison,
  currentLabel,
  comparisonLabel,
}: {
  current: { label: string; value: number }[];
  comparison: { label: string; value: number }[];
  currentLabel: string;
  comparisonLabel: string;
}) {
  const length = Math.max(current.length, comparison.length);
  const values = [...current, ...comparison].map((item) => item.value);
  const max = Math.max(...values, 1);
  const rows = Array.from({ length }, (_, index) => ({
    current: current[index],
    comparison: comparison[index],
  }));
  return <div>
    <div className="comparison-legend"><span className="current">{currentLabel}</span><span className="comparison">{comparisonLabel}</span></div>
    <div className="comparison-chart" role="img" aria-label={`Daily cost comparison for ${currentLabel} and ${comparisonLabel}`}>
      {rows.map((row, index) => {
        const currentValue = row.current?.value ?? 0;
        const comparisonValue = row.comparison?.value ?? 0;
        const direction = currentValue > comparisonValue ? "higher" : currentValue < comparisonValue ? "lower" : "equal";
        return <div className="comparison-bar-column" key={`${row.current?.label ?? "current"}-${row.comparison?.label ?? "comparison"}-${index}`}>
          <div className="comparison-bar-pair">
            <span className={`comparison-bar current ${direction}`} style={{ height: `${Math.max(currentValue ? 4 : 0, (currentValue / max) * 100)}%` }} title={`${row.current?.label ?? `Day ${index + 1}`}: $${currentValue.toFixed(2)}`} />
            <span className="comparison-bar baseline" style={{ height: `${Math.max(comparisonValue ? 4 : 0, (comparisonValue / max) * 100)}%` }} title={`${row.comparison?.label ?? `Day ${index + 1}`}: $${comparisonValue.toFixed(2)}`} />
          </div>
          <small>{index === 0 || index === length - 1 || index % 6 === 0 ? index + 1 : ""}</small>
        </div>;
      })}
    </div>
    <div className="chart-footer"><span>First day of each interval</span><span>Latest day</span></div>
  </div>;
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

export function BreakdownBars({ data, currency = true, showBars = true, valueFormatter }: { data: BreakdownItem[]; currency?: boolean; showBars?: boolean; valueFormatter?: (value: number) => string }) {
  if (!data.length) return <div className="empty-state"><strong>No connected data</strong><p>Values will appear after qualifying records are received.</p></div>;
  const max = Math.max(...data.map((item) => item.value), 0);
  return <div className={`breakdown-bars${showBars ? "" : " without-bars"}`}>{data.map((item) => <div className="breakdown-row" key={item.id ?? item.label}><div className="breakdown-label"><div className="breakdown-copy"><span>{item.label}</span>{item.detail ? <small>{item.detail}</small> : null}</div><strong>{valueFormatter ? valueFormatter(item.value) : currency ? formatCurrency(item.value) : `${item.value}%`}</strong></div>{showBars ? <div className="track"><span style={{ width: max === 0 ? "0" : `${Math.max(3, (item.value / max) * 100)}%`, background: item.color }} /></div> : null}</div>)}</div>;
}

export function Donut({ value, total, label }: { value: number; total: number; label: string }) {
  const percent = Math.min(100, Math.round((value / total) * 100));
  return <div className="donut-wrap"><div className="donut" style={{ background: `conic-gradient(var(--accent) ${percent}%, #e9ece8 0)` }}><div><strong>{percent}%</strong><span>{label}</span></div></div><div className="donut-legend"><span>Spent <strong>${value.toFixed(2)}</strong></span><span>Remaining <strong>${Math.max(0, total - value).toFixed(2)}</strong></span></div></div>;
}
