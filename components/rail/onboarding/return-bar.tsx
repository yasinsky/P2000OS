"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Setup takes the person out to a company page or the review queue and back. While
 * setup is unfinished, every other rail view carries this one-line way back, so a detour
 * never ends setup by accident.
 */
export function OnboardingReturnBar({ step, label, done, total }: { step: number; label: string; done: number; total: number }) {
  const pathname = usePathname();
  if (pathname?.startsWith("/onboarding")) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-brand-tint/60 px-3 py-2 text-sm ring-1 ring-line">
      <span className="text-ink">Setup in progress · {done} of {total} steps done. Next: <span className="font-medium">{label}</span>.</span>
      <Link prefetch={false} href={`/onboarding?step=${step}`} className="font-medium text-brand-ink hover:underline">← Back to setup</Link>
    </div>
  );
}
