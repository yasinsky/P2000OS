import type { Persona } from "@/lib/personas/types";

export function PersonaDefinitionFields({ persona }: { persona?: Persona }) {
  return <>
    <div className="persona-form-grid">
      <label>Role / persona name<input name="title" required maxLength={140} defaultValue={persona?.title} placeholder="Head of Sustainability" /></label>
      <label>Role group<input name="roleGroup" required maxLength={100} defaultValue={persona?.roleGroup} placeholder="Sustainability / ESG" /></label>
    </div>
    <label>Summary<textarea name="summary" required maxLength={2000} rows={3} defaultValue={persona?.summary} /></label>
    <div className="persona-form-grid">
      <label>Buying roles, separated by commas<input name="roles" required pattern=".*[^,\s].*" maxLength={300} defaultValue={persona?.roleInBuyingProcess.join(", ")} placeholder="champion, evaluator" /></label>
      <label>Ideal customer segment<input name="segment" required maxLength={1000} defaultValue={persona?.icp.segment} /></label>
    </div>
  </>;
}
