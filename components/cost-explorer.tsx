"use client";

import { useState } from "react";
import { BreakdownBars } from "./charts";

type WorkflowCosts = Record<string, Array<{ label: string; value: number }>>;

export function CostExplorer({ workflows }: { workflows: WorkflowCosts }) {
  const names = Object.keys(workflows);
  const [workflow, setWorkflow] = useState(names[0] ?? "");
  const selected = workflows[workflow] ? workflow : names[0];
  const components = workflows[selected] ?? [];
  const total = components.reduce((sum, item) => sum + item.value, 0);
  if (!names.length) {
    return <div className="empty-state"><strong>No connected workflow costs</strong><p>Successful usage events with resolved rates will appear here.</p></div>;
  }
  return <div className="cost-explorer"><div className="workflow-select"><label>Workflow<select value={selected} onChange={(event) => setWorkflow(event.target.value)}>{names.map((name) => <option key={name}>{name}</option>)}</select></label><div><span>Average cost per successful run</span><strong>${total.toFixed(3)}</strong></div></div><BreakdownBars data={components} /><div className="composition-total"><span>Average estimated cost</span><strong>${total.toFixed(3)}</strong><small>Calculated from {components.length} recorded billable tasks</small></div></div>;
}
