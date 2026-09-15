import { createBrowserClient } from "@supabase/ssr";

export interface SupabaseBrowserConfig {
  url: string;
  publishableKey: string;
}

// Client-side Supabase client for use in browser components. Only the anon
// key is ever exposed here; RLS enforces per-user access.
export function createSupabaseBrowserClient(config: SupabaseBrowserConfig) {
  const url = config.url.trim();
  const publishableKey = config.publishableKey.trim();

  if (!url || !publishableKey) {
    throw new Error("Sign-in is temporarily unavailable because Supabase is not configured.");
  }

  return createBrowserClient(
    url,
    publishableKey,
  );
}
