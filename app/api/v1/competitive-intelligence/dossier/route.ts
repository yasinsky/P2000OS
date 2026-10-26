import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { loadContextData } from "@/lib/competitive-intelligence/context-data";
import { buildDossierMarkdown, parseDossierSections } from "@/lib/competitive-intelligence/dossier";
import { getDossierRepository } from "@/lib/competitive-intelligence/dossier-server";
import { filterByScope } from "@/lib/dataset-view";

export const dynamic = "force-dynamic";

// GET ?sections=insights,matrix,company_dossiers&scope=<id,id|others|all>: the market dossier export as Markdown.
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const scope = url.searchParams.get("scope") ?? undefined;
    const data = await loadContextData({ scope });
    const sections = parseDossierSections(url.searchParams.get("sections"));
    const generatedAt = new Date().toISOString();
    // Latest active company dossier per company in scope, exactly as stored.
    let companyDossiers: { companyName: string; version: number; composedAt: string; markdown: string }[] = [];
    if (sections.includes("company_dossiers")) {
      const repository = getDossierRepository();
      const latest = filterByScope(await repository.listLatestDossiers(), (item) => item.companyId, scope, data.scopeCompanies)
        .filter((item) => item.status === "active");
      const stored = await Promise.all(latest.map((item) => repository.getDossier(item.companyId, item.version)));
      companyDossiers = stored.flatMap((item) => item ? [{ companyName: item.companyName, version: item.version, composedAt: item.composedAt, markdown: item.markdown }] : []);
    }
    const markdown = buildDossierMarkdown({
      generatedAt,
      scopeLabel: data.scopeLabel,
      sections,
      insights: data.insights,
      matrix: data.matrix,
      timeline: data.timeline,
      briefs: data.briefs,
      companyDossiers,
    }) + `\nCoverage: ${data.insightPage.items.length} of ${data.insightPage.total} matching insights; ${data.evidencePage.items.length} of ${data.evidencePage.total} matching evidence records. This export contains only the first page when those totals exceed the included counts.\n`;
    return new Response(markdown, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="market-dossier-${generatedAt.slice(0, 10)}.md"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return ciErrorResponse(error);
  }
}
