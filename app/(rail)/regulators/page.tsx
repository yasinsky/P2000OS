import type { Metadata } from "next";
import { TransitionalView } from "../../../components/rail/transitional-view";

export const metadata: Metadata = { title: "Regulators" };

export default function Page() {
  return (
    <TransitionalView
      title="Regulators"
      description="Regulatory and standards bodies you track, and what they changed."
      replaces={[
        { href: "/dataset?tab=companies&category=industry_governance", label: "Companies (industry governance)" },
      ]}
    />
  );
}
