import { headers } from "next/headers";
import {
  cloudflareAccessConfigFromEnvironment,
  verifyCloudflareAccessHeaders,
  type AppUser,
} from "./cloudflare-access";

/**
 * Validates and returns the canonical app identity asserted by Cloudflare
 * Access. This does not create a Supabase session or authorize an Email Intake
 * owner; callers must keep using an RLS-scoped Supabase user token until the
 * reviewed subject-to-owner exchange is implemented.
 */
export async function requireAppUser(): Promise<AppUser> {
  const config = cloudflareAccessConfigFromEnvironment(process.env);
  return verifyCloudflareAccessHeaders(await headers(), config);
}

