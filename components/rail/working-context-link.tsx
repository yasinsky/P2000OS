"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, type ComponentProps } from "react";
import { returnLabel, workingContextHref } from "../../lib/working-context";

type Props = Omit<ComponentProps<typeof Link>, "href"> & {
  href: string; back?: boolean; currentHref?: string;
  /** The list row this link sits in (an element id). Back from the detail returns to that row. */
  anchor?: string;
};

function ResolvedLink({ href, back, currentHref, anchor, ...props }: Props) {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = currentHref ?? `${pathname}${params.size ? `?${params}` : ""}${anchor ? `#${anchor}` : ""}`;
  const resolved = workingContextHref(href, current, back);
  // A Back link says where it really goes once a saved return destination replaces the default.
  const label = back && resolved !== href ? returnLabel(resolved) : null;
  return <Link prefetch={false} {...props} href={resolved}>{label ? `← Back to ${label}` : props.children}</Link>;
}

export function WorkingContextLink({ back, currentHref, anchor, ...props }: Props) {
  return <Suspense fallback={<Link prefetch={false} {...props} />}><ResolvedLink {...props} back={back} currentHref={currentHref} anchor={anchor} /></Suspense>;
}
