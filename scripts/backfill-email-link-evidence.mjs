// D2 Sequence 1 backfill: populates ei_email_link_evidence for ei_emails rows
// ingested before the link-extraction step existed (extraction now runs
// inline during parse_forwarded_email processing, going forward -- see
// supabase/functions/email-intake-processor/index.ts's persistLinkEvidence).
// Reuses scripts/harvest-email-links.mjs's existing service-role Supabase
// access pattern (list ei_emails, download raw .eml from Storage, parse).
//
// Usage (tsx, not plain node -- mime-parser.ts uses TS parameter properties
// that Node's built-in type-stripping doesn't support):
//   npx tsx scripts/backfill-email-link-evidence.mjs --dry-run   # print counts only
//   npx tsx scripts/backfill-email-link-evidence.mjs             # insert for real
// Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.
import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";
import PostalMime from "postal-mime";
import { extractLinksFromHtml, classifyEmailLink } from "../supabase/functions/_shared/link-evidence.ts";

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

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const env = parseEnv(await readFile(".env", "utf8"));
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/, "");
  const supabase = createClient(supabaseUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: emails, error } = await supabase
    .from("ei_emails")
    .select("id, user_id, ingestion_id")
    .order("received_at", { ascending: false });
  if (error) throw error;

  const { data: alreadyDone, error: doneError } = await supabase
    .from("ei_email_link_evidence")
    .select("email_id");
  if (doneError) throw doneError;
  const doneIds = new Set((alreadyDone ?? []).map((row) => row.email_id));

  const pending = emails.filter((email) => !doneIds.has(email.id));
  console.log(`${emails.length} total emails, ${doneIds.size} already have link evidence, ${pending.length} pending.`);

  let processed = 0;
  let inserted = 0;
  let skippedNoRaw = 0;

  for (const email of pending) {
    const { data: ingestion } = await supabase
      .from("ei_ingestions")
      .select("raw_eml_bucket, raw_eml_path")
      .eq("id", email.ingestion_id)
      .single();
    if (!ingestion?.raw_eml_bucket || !ingestion?.raw_eml_path) {
      skippedNoRaw += 1;
      continue;
    }

    const { data: blob } = await supabase.storage.from(ingestion.raw_eml_bucket).download(ingestion.raw_eml_path);
    if (!blob) {
      skippedNoRaw += 1;
      continue;
    }

    const bytes = await blob.arrayBuffer();
    const parsed = await PostalMime.parse(bytes, { attachmentEncoding: "arraybuffer", rfc822Attachments: true });
    const links = extractLinksFromHtml(parsed.html || "", parsed.text || "");
    processed += 1;

    if (!links.length) continue;

    const rows = links.map((link, index) => ({
      email_id: email.id,
      user_id: email.user_id,
      raw_url: link.url,
      category: classifyEmailLink(link),
      label: link.label,
      position: index,
    }));

    if (dryRun) {
      inserted += rows.length;
      continue;
    }

    const { error: insertError } = await supabase.from("ei_email_link_evidence").insert(rows);
    if (insertError) {
      console.error(`Failed to insert link evidence for email ${email.id}: ${insertError.message}`);
      continue;
    }
    inserted += rows.length;
  }

  console.log(`${dryRun ? "[dry run] " : ""}Processed ${processed} emails, ${skippedNoRaw} skipped (no raw source), ${inserted} link rows ${dryRun ? "would be" : ""} inserted.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
