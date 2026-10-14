import type { Metadata } from "next";
import { TransitionalView } from "../../../components/rail/transitional-view";

export const metadata: Metadata = { title: "Exploration" };

export default function Page() {
  return (
    <TransitionalView
      title="Exploration"
      description="Search the preserved evidence and discuss it with the assistant."
      replaces={[
        { href: "/competitive-intelligence/evidence", label: "Evidence" },
        { href: "/email-intake/search", label: "Email evidence search" },
      ]}
    />
  );
}
