import type { Metadata } from "next";
import { TransitionalView } from "../../../components/rail/transitional-view";

export const metadata: Metadata = { title: "Context" };

export default function Page() {
  return (
    <TransitionalView
      title="Context"
      description="Insights, briefs and buyer context built from the evidence."
      replaces={[
        { href: "/competitive-intelligence/insights", label: "Insights" },
        { href: "/competitive-intelligence/briefs", label: "Briefs" },
        { href: "/competitive-intelligence/briefing", label: "Briefing" },
        { href: "/competitive-intelligence/personas", label: "Persona lens" },
      ]}
    />
  );
}
