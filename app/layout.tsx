import type { Metadata } from "next";
import { headers } from "next/headers";
import { AppShell } from "../components/app-shell";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;
  const image = `${origin}/og.png`;
  return {
    metadataBase: new URL(origin),
    title: { default: "PMM OS", template: "%s · PMM OS" },
    description: "Focused intelligence and decision tools for modern product marketing teams.",
    openGraph: {
      type: "website",
      title: "PMM OS — Product Marketing Operating System",
      description: "Competitor intelligence, AI cost control, and the next generation of PMM workflows.",
      images: [{ url: image, width: 1732, height: 908, alt: "PMM OS" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "PMM OS — Product Marketing Operating System",
      description: "Competitor intelligence, AI cost control, and the next generation of PMM workflows.",
      images: [image],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body><AppShell>{children}</AppShell></body>
    </html>
  );
}
