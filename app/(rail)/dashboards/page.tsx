import type { Metadata } from "next";
import { TransitionalView } from "../../../components/rail/transitional-view";

export const metadata: Metadata = { title: "Dashboards" };

export default function Page() {
  return (
    <TransitionalView
      title="Dashboards"
      description="AI usage, spend, routing and operations."
      replaces={[
        { href: "/settings", label: "Cost and quotas (Settings)" },
        { href: "/competitive-intelligence/issues", label: "Issue Center" },
      ]}
    />
  );
}
