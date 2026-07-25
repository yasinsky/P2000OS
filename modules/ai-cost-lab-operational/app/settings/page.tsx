import type { Metadata } from "next";
import { SettingsForm } from "../../components/settings-form";
import { PageHeader } from "../../components/ui";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return <div className="page-stack"><PageHeader eyebrow="Simple defaults, visible effects" title="Settings" description="Configure currency, budget alerts, retention, and privacy for the PMM OS project." /><SettingsForm /></div>;
}
