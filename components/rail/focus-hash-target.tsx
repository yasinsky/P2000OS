"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * After Back lands on a list row (#row-id in the address), put keyboard focus on that row so the
 * next Tab continues from where the person left. The browser already scrolls to it.
 */
export function FocusHashTarget() {
  const pathname = usePathname();
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(id);
      if (!target) return;
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname]);
  return null;
}
