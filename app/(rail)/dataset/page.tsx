import type { Metadata } from "next";
import { TransitionalView } from "../../../components/rail/transitional-view";

export const metadata: Metadata = { title: "Dataset" };

export default function Page() {
  return (
    <TransitionalView
      title="Dataset"
      description="Sources, companies and incoming email in one place."
      replaces={[
        { href: "/competitive-intelligence/companies", label: "Companies" },
        { href: "/competitive-intelligence/sources", label: "Sources" },
        { href: "/email-intake", label: "Email Intake" },
        { href: "/competitive-intelligence/issues", label: "Issue Center" },
      ]}
    />
  );
}
