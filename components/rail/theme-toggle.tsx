"use client";

import { useEffect } from "react";
import { useLocalFlag } from "./local-flag";

const STORAGE_KEY = "pmm-theme-dark";

// Light is the default. Dark is an explicit, per-browser choice.
export function ThemeToggle() {
  const [dark, setDark] = useLocalFlag(STORAGE_KEY);

  useEffect(() => {
    const root = document.querySelector(".rail-app");
    if (dark) root?.setAttribute("data-theme", "dark");
    else root?.removeAttribute("data-theme");
  }, [dark]);

  function toggle() {
    setDark(!dark);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={dark}
      className="flex flex-col items-center gap-1 py-1.5 text-[11px] text-ink-muted hover:text-ink"
    >
      <span aria-hidden="true" className="flex h-8 w-14 items-center justify-center rounded-full text-base">{dark ? "\u2600" : "\u263E"}</span>
      {dark ? "Light" : "Dark"}
    </button>
  );
}
