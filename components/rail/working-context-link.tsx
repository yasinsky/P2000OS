"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, type ComponentProps } from "react";
import { workingContextHref } from "../../lib/working-context";

type Props = Omit<ComponentProps<typeof Link>, "href"> & { href: string; back?: boolean; currentHref?: string };

function ResolvedLink({ href, back, currentHref, ...props }: Props) {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = currentHref ?? `${pathname}${params.size ? `?${params}` : ""}`;
  return <Link prefetch={false} {...props} href={workingContextHref(href, current, back)} />;
}

export function WorkingContextLink({ back, currentHref, ...props }: Props) {
  return <Suspense fallback={<Link prefetch={false} {...props} />}><ResolvedLink {...props} back={back} currentHref={currentHref} /></Suspense>;
}
