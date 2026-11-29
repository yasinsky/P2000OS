import { ApiActionButton } from "../competitive-intelligence-actions";
import { Section } from "../ui";
import type { CompanyPartner } from "../../lib/competitive-intelligence/entity-repository";
import { Pill } from "./primitives";

const RELATIONSHIP: Record<CompanyPartner["relationship"], string> = {
  partner: "Partner", investor: "Investor", customer: "Customer", integration: "Integration", acquisition: "Acquisition", other: "Related",
};

/**
 * Organisations this company names in its partnership, acquisition, affiliation, funding and
 * customer statements. A name is only proposed here: it counts as a partner once accepted, and
 * only accepted partners are linked to changes.
 */
export function CompanyPartners({ companyId, partners, canEdit, linkCounts = {} }: { companyId: string; partners: CompanyPartner[]; canEdit: boolean; linkCounts?: Record<string, number> }) {
  const proposed = partners.filter((partner) => partner.state === "proposed");
  const accepted = partners.filter((partner) => partner.state === "accepted");
  return (
    <Section
      title="Partners and related organisations"
      description="Names found in this company's own statements. Each one is proposed with the sentence it came from; only the ones you accept count as partners."
      action={canEdit ? (
        <div className="flex flex-wrap gap-2">
          <ApiActionButton
            endpoint={`/api/v1/competitive-intelligence/companies/${companyId}/partners/propose`}
            pendingLabel="Reading statements…"
            success="Finished reading statements. New names await your decision below."
            className="button secondary"
          >
            Find partners in statements
          </ApiActionButton>
          <ApiActionButton
            endpoint={`/api/v1/competitive-intelligence/companies/${companyId}/links/refresh`}
            pendingLabel="Linking…"
            success="Links refreshed. Signals, events and knowledge items now point to the products and partners they name."
            className="button secondary"
          >
            Refresh links
          </ApiActionButton>
        </div>
      ) : undefined}
    >
      {!partners.length ? <p className="text-sm text-ink-muted">No partners yet. Find them in this company&apos;s partnership, acquisition and affiliation statements.</p> : null}
      {proposed.length ? (
        <ul className="space-y-3" aria-label="Proposed partners">
          {proposed.map((partner) => (
            <li key={partner.id} className="rounded-lg bg-subtle px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-ink">{partner.name}</span>
                <Pill>{RELATIONSHIP[partner.relationship]}</Pill>
                {partner.confidence !== null ? <Pill>Model confidence {partner.confidence}%</Pill> : null}
                <Pill tone="warning">To review</Pill>
              </div>
              {partner.excerpt ? <p className="mt-1 text-xs text-ink-muted">&ldquo;{partner.excerpt}&rdquo;</p> : null}
              {canEdit ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <ApiActionButton endpoint={`/api/v1/competitive-intelligence/partners/${partner.id}`} body={{ decision: "accepted" }} pendingLabel="Saving…" success="Partner accepted." className="button">Accept</ApiActionButton>
                  <ApiActionButton endpoint={`/api/v1/competitive-intelligence/partners/${partner.id}`} body={{ decision: "rejected" }} pendingLabel="Saving…" success="Name rejected; it will not be proposed again." className="button secondary">Reject</ApiActionButton>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {accepted.length ? (
        <ul className={`flex flex-wrap gap-2 ${proposed.length ? "mt-4" : ""}`} aria-label="Accepted partners">
          {accepted.map((partner) => {
            const linked = linkCounts[`partner:${partner.id}`] ?? 0;
            return <li key={partner.id}><Pill tone="success">{partner.name} · {RELATIONSHIP[partner.relationship]} · {linked ? `named in ${linked} statement${linked === 1 ? "" : "s"}` : "not named in other statements yet"}</Pill>{linked ? <a className="ml-2 text-xs text-brand-ink hover:underline" href={`/exploration?tab=signals&scope=${encodeURIComponent(companyId)}&linked=${encodeURIComponent(`partner:${partner.id}`)}`}>Show signals →</a> : null}</li>;
          })}
        </ul>
      ) : null}
    </Section>
  );
}
