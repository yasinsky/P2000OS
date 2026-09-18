import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { fetchClassifiedContent, SourceAcquisitionError } from "@/lib/competitive-intelligence/collection";
import { D1UsageEventTelemetry } from "@/lib/ai-telemetry/d1-usage-telemetry";
import { getServerAiQuotaAdvisor } from "@/lib/ai-routing/service";
import { taskKindScopeId } from "@/lib/ai-routing/quota-advisor";

export const dynamic = "force-dynamic";

// D2 Sequence 3: unlike resolution's $0 (a redirect-only fetch with no body
// download), capture also pays for outbound bandwidth to fetch the page/PDF
// and Storage to persist it. This is a placeholder until real costs are
// measured -- carried as an open item into implementation, same as Sequence
// 2's own placeholder.
const ESTIMATED_COST_PER_CAPTURE_USD = 0.002;

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ emailId: string; linkId: string }> },
) {
  const { emailId, linkId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const link = await repository.getLinkEvidence(emailId, linkId);
  if (!link) return NextResponse.json({ error: "Link not found." }, { status: 404 });
  if (link.category !== "content" || !link.resolvedUrl) {
    return NextResponse.json({ error: "Only a resolved content link can be captured." }, { status: 400 });
  }

  const quotaAdvisor = getServerAiQuotaAdvisor();
  const scopeId = taskKindScopeId("email-intake", "link_capture");
  const quota = await quotaAdvisor.checkQuota("task_kind", scopeId, ESTIMATED_COST_PER_CAPTURE_USD);
  if (!quota.allowed) {
    return NextResponse.json({ error: quota.reason ?? "The link capture quota would be exceeded." }, { status: 429 });
  }

  const telemetry = new D1UsageEventTelemetry(env.DB);
  const nowIso = new Date().toISOString();
  const startedAt = Date.now();
  const externalEventId = `email-link-capture:${linkId}`;

  try {
    const captured = await fetchClassifiedContent(link.resolvedUrl);
    const { storedContentPath } = await repository.captureLinkContent(emailId, linkId, {
      bytes: captured.bytes,
      contentType: captured.contentType,
      normalizedText: captured.normalizedText,
      fetchedAt: nowIso,
    });
    await telemetry.reportUsageEvent({
      external_event_id: externalEventId,
      timestamp: nowIso,
      project: "pmm-os",
      module: "email-intake",
      workflow: "link-resolution",
      task: "link_capture",
      provider: "link-capture",
      model: "content-capture",
      environment: process.env.NODE_ENV === "production" ? "production" : "development",
      usage: {
        input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_tokens: 0,
        image_units: 0, audio_units: 0, tool_calls: 0, search_count: 0,
        page_count: 1, credit_count: 0, browser_minutes: 0,
      },
      latency_ms: Date.now() - startedAt,
      retry_count: 0,
      status: "success",
      trace_id: emailId,
      metadata: { email_id: emailId, link_id: linkId, content_type: captured.contentType, byte_size: captured.bytes.byteLength },
      raw_usage: {},
    });
    return NextResponse.json({
      contentType: captured.contentType,
      storedContentPath,
      normalizedText: captured.normalizedText,
      fetchedAt: nowIso,
    });
  } catch (error) {
    await telemetry.reportUsageEvent({
      external_event_id: externalEventId,
      timestamp: nowIso,
      project: "pmm-os",
      module: "email-intake",
      workflow: "link-resolution",
      task: "link_capture",
      provider: "link-capture",
      model: "content-capture",
      environment: process.env.NODE_ENV === "production" ? "production" : "development",
      usage: {
        input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_tokens: 0,
        image_units: 0, audio_units: 0, tool_calls: 0, search_count: 0,
        page_count: 0, credit_count: 0, browser_minutes: 0,
      },
      latency_ms: Date.now() - startedAt,
      retry_count: 0,
      status: "failed",
      trace_id: emailId,
      metadata: {
        email_id: emailId,
        link_id: linkId,
        error_code: error instanceof SourceAcquisitionError ? error.code : "UNKNOWN",
      },
      raw_usage: {},
    });
    const message = error instanceof SourceAcquisitionError ? error.message : "The link content could not be captured.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
