import { env } from "cloudflare:workers";
import { NextResponse } from "next/server";
import { getSupabaseEmailIntakeRepository } from "@/lib/email-intake/supabase-repository";
import { resolveRedirectChain, SourceAcquisitionError } from "@/lib/competitive-intelligence/collection";
import { classifyResolvedLink } from "@/supabase/functions/_shared/link-evidence";
import { planLinkResolution } from "@/lib/email-intake/sender-profile";
import { D1UsageEventTelemetry } from "@/lib/ai-telemetry/d1-usage-telemetry";
import { getServerAiQuotaAdvisor } from "@/lib/ai-routing/service";
import { taskKindScopeId } from "@/lib/ai-routing/quota-advisor";

export const dynamic = "force-dynamic";

// D2 Sequence 2: resolution has no third-party billing (it's our own bounded
// outbound fetch, same infra as any other Worker request) -- the quota check
// below is real (it still respects any existing budget for this scope), but
// the cost this operation itself adds is genuinely $0, not a placeholder.
const ESTIMATED_COST_PER_LINK_USD = 0;
// Keeps one click inside Workers' execution limits and bounds worst-case
// quota/spend exposure from a single request, independent of cost-per-link.
const MAX_LINKS_PER_REQUEST = 30;

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ emailId: string }> },
) {
  const { emailId } = await params;
  const repository = await getSupabaseEmailIntakeRepository();
  if (!repository.authenticated) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const email = await repository.getEmail(emailId);
  if (!email) return NextResponse.json({ error: "Email not found." }, { status: 404 });

  const resolvable = (await repository.listResolvableLinkEvidence(emailId)).slice(0, MAX_LINKS_PER_REQUEST);
  if (!resolvable.length) return NextResponse.json({ resolved: [], skipped: [], failedCount: 0 });

  // Confirmed sender rules answer these links without an outbound fetch --
  // that saved fetch is the payoff for the corrections the user already made.
  const rules = email.originalSenderEmail
    ? await repository.listSenderLinkRules(email.originalSenderEmail)
    : [];
  const plan = new Map(planLinkResolution({ links: resolvable, rules }).map((decision) => [decision.linkId, decision]));
  const skipped = [...plan.values()].flatMap((decision) => (decision.action === "skip"
    ? [{ id: decision.linkId, ruleId: decision.ruleId, reason: decision.reason, category: decision.category }]
    : []));
  const toFetch = resolvable.filter((link) => plan.get(link.id)?.action !== "skip");

  const quotaAdvisor = getServerAiQuotaAdvisor();
  const scopeId = taskKindScopeId("email-intake", "link_resolution");
  const quota = await quotaAdvisor.checkQuota(
    "task_kind",
    scopeId,
    toFetch.length * ESTIMATED_COST_PER_LINK_USD,
  );
  if (!quota.allowed) {
    return NextResponse.json({ error: quota.reason ?? "The link resolution quota would be exceeded." }, { status: 429 });
  }

  const telemetry = new D1UsageEventTelemetry(env.DB);
  const nowIso = () => new Date().toISOString();
  const updates: Array<{ id: string; resolvedUrl: string; category: "content" | "social" | "tracking" | "utility" }> = [];
  let failedCount = 0;

  for (const link of toFetch) {
    const startedAt = Date.now();
    try {
      const { finalUrl } = await resolveRedirectChain(link.rawUrl, {
        renderer: null,
        preserveCampaignParameters: true,
        // A known social/utility redirect target is already classified. Do
        // not fetch it merely to prove the redirect (LinkedIn and Instagram
        // intentionally block generic crawlers in robots.txt).
        acceptRedirectTarget: (targetUrl) => {
          const targetCategory = classifyResolvedLink(targetUrl);
          return targetCategory === "social" || targetCategory === "utility";
        },
      });
      const category = classifyResolvedLink(finalUrl);
      updates.push({ id: link.id, resolvedUrl: finalUrl, category });
      await telemetry.reportUsageEvent({
        external_event_id: `email-link-resolve:${link.id}`,
        timestamp: nowIso(),
        project: "pmm-os",
        module: "email-intake",
        workflow: "link-resolution",
        task: "link_resolution",
        provider: "link-resolution",
        model: "redirect-resolve",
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
        metadata: { email_id: emailId, link_id: link.id },
        raw_usage: {},
      });
    } catch (error) {
      failedCount += 1;
      await telemetry.reportUsageEvent({
        external_event_id: `email-link-resolve:${link.id}`,
        timestamp: nowIso(),
        project: "pmm-os",
        module: "email-intake",
        workflow: "link-resolution",
        task: "link_resolution",
        provider: "link-resolution",
        model: "redirect-resolve",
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
          link_id: link.id,
          error_code: error instanceof SourceAcquisitionError ? error.code : "UNKNOWN",
        },
        raw_usage: {},
      });
    }
  }

  await repository.updateResolvedLinkEvidence(emailId, updates);
  const applications = new Map<string, number>();
  for (const entry of skipped) applications.set(entry.ruleId, (applications.get(entry.ruleId) ?? 0) + 1);
  await repository.recordSenderLinkRuleApplications(applications);
  const resolved = updates.map(({ id, resolvedUrl, category }) => ({ id, resolvedUrl, category }));
  return NextResponse.json({ resolved, skipped, failedCount });
}
