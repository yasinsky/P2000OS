import type { NextConfig } from "next";

type Redirect = { source: string; destination: string; permanent: false; has?: { type: "query"; key: string; value: string }[] };

const industry = { type: "query", key: "category", value: "industry_governance" } as const;
const archived = { type: "query", key: "showArchived", value: "1" } as const;

// Views that moved into the Dataset view keep their old URLs working. Most
// specific rules come first so the matching query parameters are carried over.
const moved: Redirect[] = [
  { source: "/competitive-intelligence", destination: "/context", permanent: false },
  { source: "/competitive-intelligence/companies", has: [industry, archived], destination: "/dataset?tab=companies&category=industry_governance&showArchived=1", permanent: false },
  { source: "/competitive-intelligence/companies", has: [industry], destination: "/dataset?tab=companies&category=industry_governance", permanent: false },
  { source: "/competitive-intelligence/companies", has: [archived], destination: "/dataset?tab=companies&showArchived=1", permanent: false },
  { source: "/competitive-intelligence/companies", destination: "/dataset?tab=companies", permanent: false },
  { source: "/competitive-intelligence/sources", has: [archived], destination: "/dataset?tab=sources&showArchived=1", permanent: false },
  { source: "/competitive-intelligence/sources", destination: "/dataset?tab=sources", permanent: false },
  { source: "/competitive-intelligence/context/timeline", destination: "/context?tab=timeline", permanent: false },
  { source: "/competitive-intelligence/insights", has: [{ type: "query", key: "company", value: "(?<companyId>[^/]+)" }], destination: "/context?scope=:companyId", permanent: false },
  { source: "/competitive-intelligence/insights", destination: "/context", permanent: false },
  { source: "/competitive-intelligence/briefs", destination: "/context?tab=dossiers", permanent: false },
  { source: "/competitive-intelligence/briefing", destination: "/context?tab=dossiers", permanent: false },
  // The PRD route for the company dossier predates the rail shell; it lives on the company page.
  { source: "/competitive-intelligence/companies/:companyId/dossier", destination: "/competitive-intelligence/companies/:companyId?tab=dossier", permanent: false },
  { source: "/competitive-intelligence/evidence", destination: "/exploration?tab=evidence", permanent: false },
  { source: "/email-intake/search", destination: "/exploration?tab=evidence", permanent: false },
  { source: "/email-intake", destination: "/dataset?tab=files", permanent: false },
  { source: "/email-intake/settings", destination: "/settings?tab=intake", permanent: false },
];

const nextConfig: NextConfig = {
  async redirects() {
    return moved;
  },
};

export default nextConfig;
