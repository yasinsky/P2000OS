import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";
import "./personas.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "localhost:3000";
  const protocol = requestHeaders.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const origin = `${protocol}://${host}`;
  const image = `${origin}/og-pmm-os.png`;
  return {
    metadataBase: new URL(origin),
    robots: { index: false, follow: false },
    title: { default: "PMM OS", template: "%s · PMM OS" },
    description: "Focused intelligence and decision tools for modern product marketing teams.",
    openGraph: {
      type: "website",
      title: "PMM OS — Product Marketing Operating System",
      description: "Market dossier, preserved email evidence and PMM workflows.",
      images: [{ url: image, width: 1731, height: 909, alt: "PMM OS — Product Marketing Operating System" }],
    },
    twitter: {
      card: "summary_large_image",
      title: "PMM OS — Product Marketing Operating System",
      description: "Market dossier, preserved email evidence and PMM workflows.",
      images: [image],
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
