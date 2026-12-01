import type { SupabaseClient } from "@supabase/supabase-js";
import { formatTaggedCaptureAddress } from "../../supabase/functions/_shared/capture-address";

/**
 * Capture tags (migration 20261201100000): a per-workstream, expiring token inside the capture address.
 * Mail sent to the tagged address is accepted from any sender and attached to the workstream.
 * Reads go through the person's own Supabase session (row-level security); tags are created and revoked
 * only through the security-definer functions.
 */

const CAPTURE_DOMAIN = process.env.POSTMARK_CAPTURE_DOMAIN ?? process.env.POSTMARK_INBOUND_DOMAIN ?? "inbound.pmm.zone";
const CAPTURE_SUFFIX = process.env.POSTMARK_CAPTURE_SUFFIX ?? "hi";

export class CaptureTagError extends Error {
  constructor(message: string, readonly code: "NO_ADDRESS" | "AUTH_REQUIRED" | "UNAVAILABLE") {
    super(message);
  }
}

export interface CaptureTag {
  id: string;
  token: string;
  status: "active" | "revoked" | "expired";
  expiresAt: string;
  expectedSenderDomains: string[];
}

export interface TagArrivalLink { rawUrl: string; resolvedUrl: string | null; category: string; label: string | null }

export interface TagArrival {
  ingestionId: string;
  /** Null while the email is still being read. */
  emailId: string | null;
  status: "processing" | "ready" | "failed";
  subject: string | null;
  senderEmail: string | null;
  receivedAt: string;
  bodyText: string | null;
  links: TagArrivalLink[];
}

type TagRow = { id: string; token: string; status: CaptureTag["status"]; expires_at: string; expected_sender_domains: string[] | null };
const tagFrom = (row: TagRow): CaptureTag => ({ id: row.id, token: row.token, status: row.status, expiresAt: row.expires_at, expectedSenderDomains: row.expected_sender_domains ?? [] });

export function taggedAddress(handle: string, token: string) {
  return formatTaggedCaptureAddress(handle, CAPTURE_SUFFIX, CAPTURE_DOMAIN, token);
}

/** The person's active capture handle, or null when they have not chosen one. This is the "verify the alias" check. */
export async function readActiveHandle(supabase: SupabaseClient): Promise<string | null> {
  const { data, error } = await supabase.from("ei_capture_handles").select("handle").eq("status", "active").maybeSingle();
  if (error) throw new CaptureTagError("The capture address could not be checked.", "UNAVAILABLE");
  return (data as { handle: string } | null)?.handle ?? null;
}

export async function createCaptureTag(supabase: SupabaseClient, input: { workstreamId: string; expectedSenderDomains: string[]; ttlDays?: number }): Promise<CaptureTag> {
  const { data, error } = await supabase.rpc("create_ei_capture_tag", {
    p_workstream_ref: input.workstreamId, p_expected_sender_domains: input.expectedSenderDomains, p_ttl_days: input.ttlDays ?? 30,
  });
  if (error) {
    if (error.message.includes("EI_CAPTURE_HANDLE_MISSING")) throw new CaptureTagError("Choose your capture address in Settings first.", "NO_ADDRESS");
    if (error.message.includes("AUTH_REQUIRED")) throw new CaptureTagError("Your account is not connected to email capture.", "AUTH_REQUIRED");
    throw new CaptureTagError("The capture address could not be prepared.", "UNAVAILABLE");
  }
  const row = (data as TagRow[] | null)?.[0];
  if (!row) throw new CaptureTagError("The capture address could not be prepared.", "UNAVAILABLE");
  return tagFrom(row);
}

export async function revokeCaptureTag(supabase: SupabaseClient, workstreamId: string): Promise<void> {
  const { error } = await supabase.rpc("revoke_ei_capture_tag", { p_workstream_ref: workstreamId });
  if (error) throw new CaptureTagError("The capture address could not be closed.", "UNAVAILABLE");
}

/** The workstream's tag: its active one, or the most recent. */
export async function readWorkstreamTag(supabase: SupabaseClient, workstreamId: string): Promise<CaptureTag | null> {
  const { data, error } = await supabase.from("ei_capture_tags")
    .select("id, token, status, expires_at, expected_sender_domains").eq("workstream_ref", workstreamId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new CaptureTagError("The capture address could not be read.", "UNAVAILABLE");
  if (!data) return null;
  const tag = tagFrom(data as TagRow);
  return tag.status === "active" && Date.parse(tag.expiresAt) <= Date.now() ? { ...tag, status: "expired" } : tag;
}

/** Mail accepted through this tag, newest first, with the links the processor extracted. */
export async function listTagArrivals(supabase: SupabaseClient, tagId: string): Promise<TagArrival[]> {
  const { data: ingestions, error } = await supabase.from("ei_ingestions")
    .select("id, received_at, status, forwarding_sender_normalized").eq("capture_tag_id", tagId).order("received_at", { ascending: false }).limit(50);
  if (error) throw new CaptureTagError("The arrived mail could not be read.", "UNAVAILABLE");
  const rows = (ingestions ?? []) as Array<{ id: string; received_at: string; status: string; forwarding_sender_normalized: string | null }>;
  if (!rows.length) return [];
  const { data: emails, error: emailError } = await supabase.from("ei_emails")
    .select("id, ingestion_id, subject_raw, original_sender_email_normalized, body_text, parsing_status").in("ingestion_id", rows.map((row) => row.id));
  if (emailError) throw new CaptureTagError("The arrived mail could not be read.", "UNAVAILABLE");
  const emailRows = (emails ?? []) as Array<{ id: string; ingestion_id: string; subject_raw: string | null; original_sender_email_normalized: string | null; body_text: string | null; parsing_status: string }>;
  const byIngestion = new Map(emailRows.map((row) => [row.ingestion_id, row]));
  const { data: links, error: linkError } = emailRows.length
    ? await supabase.from("ei_email_link_evidence").select("email_id, raw_url, resolved_url, category, label, position").in("email_id", emailRows.map((row) => row.id)).order("position")
    : { data: [], error: null };
  if (linkError) throw new CaptureTagError("The links in the arrived mail could not be read.", "UNAVAILABLE");
  const linksByEmail = new Map<string, TagArrivalLink[]>();
  for (const link of (links ?? []) as Array<{ email_id: string; raw_url: string; resolved_url: string | null; category: string; label: string | null }>) {
    linksByEmail.set(link.email_id, [...(linksByEmail.get(link.email_id) ?? []), { rawUrl: link.raw_url, resolvedUrl: link.resolved_url, category: link.category, label: link.label }]);
  }
  return rows.map((row) => {
    const email = byIngestion.get(row.id);
    const failed = row.status === "failed" || email?.parsing_status === "failed";
    return {
      ingestionId: row.id, emailId: email?.id ?? null, status: failed ? "failed" : email ? "ready" : "processing",
      subject: email?.subject_raw ?? null, senderEmail: email?.original_sender_email_normalized ?? row.forwarding_sender_normalized,
      receivedAt: row.received_at, bodyText: email?.body_text ?? null, links: email ? linksByEmail.get(email.id) ?? [] : [],
    };
  });
}
