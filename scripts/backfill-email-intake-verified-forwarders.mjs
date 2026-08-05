// One-time idempotent backfill: verify the ei_verified_email_addresses rows
// for the senders that were temporarily allowed by
// supabase/functions/_shared/temporary-forwarder-allowlist.ts, so removing
// that bypass does not quarantine mail that currently works.
//
// This intentionally only UPDATEs existing rows for these known addresses;
// it never inserts a row for an address it cannot already see, so it is safe
// to leave in the repository without granting it authority to verify an
// arbitrary email for an arbitrary account.
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";

const TEMPORARY_ALLOWED_FORWARDERS = ["yasinsky.dv@gmail.com", "dmitriy@ctrlprint.se"];

function parseEnv(source) {
  return Object.fromEntries(source
    .split(/\r?\n/)
    .filter((line) => line && !line.trimStart().startsWith("#") && line.includes("="))
    .map((line) => {
      const separator = line.indexOf("=");
      const key = line.slice(0, separator).trim();
      let value = line.slice(separator + 1).trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      return [key, value];
    }));
}

const env = { ...parseEnv(fs.readFileSync(".env.local", "utf8")), ...process.env };
const url = env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceRoleKey) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
  process.exit(1);
}

const client = createClient(url, serviceRoleKey, { auth: { autoRefreshToken: false, persistSession: false } });

for (const emailNormalized of TEMPORARY_ALLOWED_FORWARDERS) {
  const { data: existing, error: selectError } = await client
    .from("ei_verified_email_addresses")
    .select("id, user_id, is_verified, disabled_at")
    .eq("email_normalized", emailNormalized)
    .is("disabled_at", null)
    .maybeSingle();

  if (selectError) {
    console.error(`${emailNormalized}: could not look up existing row — ${selectError.message}`);
    continue;
  }
  if (!existing) {
    console.warn(`${emailNormalized}: no enabled ei_verified_email_addresses row found — skipped (not inserted, since ownership can't be inferred).`);
    continue;
  }
  if (existing.is_verified) {
    console.log(`${emailNormalized}: already verified — no change.`);
    continue;
  }

  const { error: updateError } = await client
    .from("ei_verified_email_addresses")
    .update({ is_verified: true, verified_at: new Date().toISOString() })
    .eq("id", existing.id);

  if (updateError) {
    console.error(`${emailNormalized}: verification backfill failed — ${updateError.message}`);
    continue;
  }
  console.log(`${emailNormalized}: verified (user_id=${existing.user_id}).`);
}
