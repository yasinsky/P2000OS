import { ciErrorResponse } from "@/lib/competitive-intelligence/http";
import { loadContextData } from "@/lib/competitive-intelligence/context-data";
import { buildDossierMarkdown, parseDossierSections } from "@/lib/competitive-intelligence/dossier";

export const dynamic = "force-dynamic";

// GET ?sections=insights,matrix&scope=<id,id|others|all>: a Markdown download.
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const data = await loadContextData({ scope: url.searchParams.get("scope") ?? undefined });
    const generatedAt = new Date().toISOString();
    const markdown = buildDossierMarkdown({
      generatedAt,
      scopeLabel: data.scopeLabel,
      sections: parseDossierSections(url.searchParams.get("sections")),
      insights: data.insights,
      matrix: data.matrix,
      timeline: data.timeline,
      briefs: data.briefs,
    });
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
