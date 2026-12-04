"use client";

import { useEffect, useRef } from "react";

/**
 * A polite live region for results that the server renders, such as a changed period or filter.
 * The text is written after mount, so it is announced when it changes, not only when it first exists.
 */
export function Announce({ message }: { message: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (ref.current) ref.current.textContent = message; }, [message]);
  return <p ref={ref} role="status" aria-live="polite" className="sr-only" />;
}
