import { createClient } from "@supabase/supabase-js";

// Service-role client for privileged server-only operations (e.g. signed URL
// issuance across tenants). Bypasses RLS - never import this into client code
// and never construct it with a request-scoped/user session.
export function createSupabaseServiceRoleClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error("Supabase service role credentials are not configured.");
  }

  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
