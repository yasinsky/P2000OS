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
    title: { default: "AI Cost Lab", template: "%s · AI Cost Lab" },
    description: "Track AI usage, understand every cost, and spot issues before they grow.",
    openGraph: {
      type: "website",
      title: "AI Cost Lab",
      description: "AI spend, with every number explained.",
      images: [{ url: image, width: 1744, height: 918, alt: "AI Cost Lab cost dashboard preview" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "AI Cost Lab",
      description: "AI spend, with every number explained.",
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
