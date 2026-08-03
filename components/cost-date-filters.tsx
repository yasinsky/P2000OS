"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { resolveCostPeriodSelection, type CostComparisonMode, type CostRangePreset } from "../lib/cost-periods";

const presets: Array<{ value: CostRangePreset; label: string }> = [
  { value: "14d", label: "14 days" },
  { value: "30d", label: "30 days" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "custom", label: "Custom" },
];

function CompareOption({ value, label, selected }: {
  value: CostComparisonMode;
  label: string;
  selected: boolean;
}) {
  return <label className="compare-option"><input type="radio" name="compare" value={value} defaultChecked={selected} /><span>{label}</span></label>;
}

export function CostDateFilters() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const params = Object.fromEntries(searchParams.entries());
  const selection = resolveCostPeriodSelection(params);
  const supportsComparison = pathname === "/costs";

  function presetHref(preset: CostRangePreset) {
    const next = new URLSearchParams(searchParams.toString());
    next.set("range", preset);
    if (preset === "custom") {
      next.set("start", selection.current.startInput);
      next.set("end", selection.current.endInput);
    } else {
      next.delete("start");
      next.delete("end");
    }
    return `${pathname}?${next.toString()}`;
  }

  return <section className="cost-filter-panel cost-center-filter" aria-label="Cost Center reporting period">
    <div className="cost-filter-heading">
      <div><span>Reporting period</span><strong>{selection.current.label}</strong></div>
      <p>{supportsComparison && selection.comparison ? <>Compared with <strong>{selection.comparison.label}</strong></> : "Range follows you across Cost Lab"}</p>
    </div>
    <div className="cost-filter-controls">
      <nav className="date-presets" aria-label="Date range presets">
        {presets.map((preset) => <Link key={preset.value} href={presetHref(preset.value)} className={selection.preset === preset.value ? "active" : ""} aria-current={selection.preset === preset.value ? "page" : undefined}>{preset.label}</Link>)}
      </nav>
      <form className="cost-filter-form" action={pathname} method="get">
        <input type="hidden" name="range" value={selection.preset} />
        {selection.preset === "custom" ? <div className="date-input-group current-date-inputs">
          <label>From<input type="date" name="start" defaultValue={selection.current.startInput} required /></label>
          <label>To<input type="date" name="end" defaultValue={selection.current.endInput} required /></label>
        </div> : null}
        {supportsComparison ? <>
          <fieldset className="compare-options">
            <legend>Compare</legend>
            <CompareOption value="previous" label="Previous" selected={selection.comparisonMode === "previous"} />
            <CompareOption value="custom" label="Custom" selected={selection.comparisonMode === "custom"} />
            <CompareOption value="none" label="Off" selected={selection.comparisonMode === "none"} />
          </fieldset>
          <div className="date-input-group comparison-date-inputs">
            <label>Compare from<input type="date" name="compareStart" defaultValue={selection.comparison?.startInput ?? selection.current.startInput} /></label>
            <label>Compare to<input type="date" name="compareEnd" defaultValue={selection.comparison?.endInput ?? selection.current.endInput} /></label>
          </div>
        </> : null}
        {selection.preset === "custom" || supportsComparison ? <button className="button primary" type="submit">Apply</button> : null}
      </form>
    </div>
  </section>;
}
