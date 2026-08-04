import { createBrowserClient } from "@supabase/ssr";

// Client-side Supabase client for use in browser components. Only the anon
// key is ever exposed here; RLS enforces per-user access.
export function createSupabaseBrowserClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
