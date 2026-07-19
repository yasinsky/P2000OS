"use client";

import { useState } from "react";
import { BreakdownBars } from "./charts";

const workflows = {
  "Daily competitor brief": [
    { label: "Web collection", value: 0.03 },
    { label: "Change classification", value: 0.01 },
    { label: "Strategic analysis", value: 0.06 },
    { label: "Final synthesis", value: 0.04 },
    { label: "Email delivery", value: 0.001 },
  ],
  "Daily competitor scan": [
    { label: "Firecrawl searches", value: 0.05 },
    { label: "Page extraction", value: 0.024 },
    { label: "Change classification", value: 0.018 },
    { label: "Result storage", value: 0.002 },
  ],
  "Customer brief": [
    { label: "Signal extraction", value: 0.021 },
    { label: "Context assembly", value: 0.012 },
    { label: "Brief generation", value: 0.078 },
    { label: "Quality check", value: 0.016 },
  ],
};

export function CostExplorer() {
  const [workflow, setWorkflow] = useState<keyof typeof workflows>("Daily competitor brief");
  const components = workflows[workflow];
  const total = components.reduce((sum, item) => sum + item.value, 0);
  return <div className="cost-explorer"><div className="workflow-select"><label>Workflow<select value={workflow} onChange={(event) => setWorkflow(event.target.value as keyof typeof workflows)}>{Object.keys(workflows).map((name) => <option key={name}>{name}</option>)}</select></label><div><span>Cost per successful run</span><strong>${total.toFixed(3)}</strong></div></div><BreakdownBars data={components} /><div className="composition-total"><span>Total estimated cost</span><strong>${total.toFixed(3)}</strong><small>Calculated from {components.length} billable operations</small></div></div>;
}
