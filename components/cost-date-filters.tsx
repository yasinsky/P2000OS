import type { CostComparisonMode, CostPeriodSelection, CostRangePreset } from "../lib/cost-periods";

const presets: Array<{ value: CostRangePreset; label: string }> = [
  { value: "14d", label: "Past 14 days" },
  { value: "30d", label: "Past 30 days" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "custom", label: "Custom" },
];

function presetHref(preset: CostRangePreset, selection: CostPeriodSelection) {
  const params = new URLSearchParams({ range: preset, compare: selection.comparisonMode });
  if (preset === "custom") {
    params.set("start", selection.current.startInput);
    params.set("end", selection.current.endInput);
  }
  if (selection.comparisonMode === "custom" && selection.comparison) {
    params.set("compareStart", selection.comparison.startInput);
    params.set("compareEnd", selection.comparison.endInput);
  }
  return `/costs?${params.toString()}`;
}

function CompareOption({ value, label, selected }: {
  value: CostComparisonMode;
  label: string;
  selected: boolean;
}) {
  return <label className="compare-option"><input type="radio" name="compare" value={value} defaultChecked={selected} /><span>{label}</span></label>;
}

export function CostDateFilters({ selection }: { selection: CostPeriodSelection }) {
  return <section className="cost-filter-panel" aria-label="Cost reporting period">
    <div className="cost-filter-heading">
      <div><span>Reporting period</span><strong>{selection.current.label}</strong></div>
      {selection.comparison ? <p>Compared with <strong>{selection.comparison.label}</strong></p> : <p>Comparison is off</p>}
    </div>
    <nav className="date-presets" aria-label="Date range presets">
      {presets.map((preset) => <a key={preset.value} href={presetHref(preset.value, selection)} className={selection.preset === preset.value ? "active" : ""} aria-current={selection.preset === preset.value ? "page" : undefined}>{preset.label}</a>)}
    </nav>
    <form className="cost-filter-form" action="/costs" method="get">
      <input type="hidden" name="range" value={selection.preset} />
      {selection.preset === "custom" ? <div className="date-input-group current-date-inputs">
        <label>From<input type="date" name="start" defaultValue={selection.current.startInput} required /></label>
        <label>To<input type="date" name="end" defaultValue={selection.current.endInput} required /></label>
      </div> : null}
      <fieldset className="compare-options">
        <legend>Compare</legend>
        <CompareOption value="previous" label="Previous period" selected={selection.comparisonMode === "previous"} />
        <CompareOption value="custom" label="Custom interval" selected={selection.comparisonMode === "custom"} />
        <CompareOption value="none" label="Off" selected={selection.comparisonMode === "none"} />
      </fieldset>
      <div className="date-input-group comparison-date-inputs">
        <label>Compare from<input type="date" name="compareStart" defaultValue={selection.comparison?.startInput ?? selection.current.startInput} /></label>
        <label>Compare to<input type="date" name="compareEnd" defaultValue={selection.comparison?.endInput ?? selection.current.endInput} /></label>
      </div>
      <button className="button primary" type="submit">Apply filters</button>
    </form>
  </section>;
}
