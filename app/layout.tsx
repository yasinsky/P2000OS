import type { Metadata } from "next";
import { headers } from "next/headers";
import { AppShell } from "../components/app-shell";
import { getShellStatus } from "../lib/cost-lab-data";
import { relativeTime } from "../lib/cost-lab-metrics";
import { getCiRepository } from "../lib/competitive-intelligence/repository";
import { getSupabaseEmailIntakeRepository } from "../lib/email-intake/supabase-repository";
import { createTtlCache, measureOperation } from "../lib/monitoring";
import "./globals.css";

const getCachedShellStatuses = createTtlCache(
  () => measureOperation("page", "app_shell.status", () => Promise.all([
    getShellStatus(),
    getCiRepository().getShellStatus(),
  ])),
  30_000,
);

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;
  const image = `${origin}/og-pmm-os.png`;
  return {
    metadataBase: new URL(origin),
    title: { default: "PMM OS", template: "%s · PMM OS" },
    description: "Focused intelligence and decision tools for modern product marketing teams.",
    openGraph: {
      type: "website",
      title: "PMM OS — Product Marketing Operating System",
      description: "Competitor intelligence, AI cost control, and the next generation of PMM workflows.",
      images: [{ url: image, width: 1731, height: 909, alt: "PMM OS — Product Marketing Operating System" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "PMM OS — Product Marketing Operating System",
      description: "Competitor intelligence, AI cost control, and the next generation of PMM workflows.",
      images: [image],
    },
  };
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [[shellStatus, competitiveStatus], emailIntakeStatus] = await Promise.all([
    getCachedShellStatuses(),
    getSupabaseEmailIntakeRepository().then((repository) => repository.getShellStatus()),
  ]);
  return (
    <html lang="en">
      <body><AppShell status={{
        connected: shellStatus.connected,
        projectName: shellStatus.projectName,
        environment: shellStatus.environment,
        freshness: relativeTime(shellStatus.receivedAt),
        telemetryStatus: shellStatus.telemetryStatus,
        unmappedAttempts: shellStatus.unmappedAttempts,
      }} competitiveStatus={{
        connected: competitiveStatus.connected,
        companies: competitiveStatus.companies,
        freshness: relativeTime(competitiveStatus.lastCheck),
        unresolved: competitiveStatus.unresolved,
      }} emailIntakeStatus={{
        connected: emailIntakeStatus.connected,
        emails: emailIntakeStatus.emails,
        unresolved: emailIntakeStatus.unresolved,
      }}>{children}</AppShell></body>
    </html>
  );
}
