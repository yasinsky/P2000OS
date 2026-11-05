import { perWorkspace } from "../workspace/server";
import { CiEventService } from "./event-service";
import { getEventRepository } from "./events-repository";
import { getCiRepository } from "./repository";
import { getCompetitiveIntelligenceService } from "./service";
import { normalizePublicUrl } from "./validation";

/**
 * Server wiring for event workflows. A manual event's source URL goes through the
 * normal collector: an existing source with that URL is reused, otherwise a source is
 * registered as "collect once" so it is captured now and not monitored afterwards.
 */
const serviceCache = new Map<string, CiEventService>();

export function getEventService() {
  return perWorkspace(serviceCache, () => new CiEventService({
    repository: getCiRepository(),
    events: getEventRepository(),
    collector: {
      async collect(companyId, url) {
        const repository = getCiRepository();
        const ci = getCompetitiveIntelligenceService();
        const canonicalUrl = normalizePublicUrl(url);
        const existing = (await repository.listSources(companyId)).find((source) => source.canonicalUrl === canonicalUrl);
        const source = existing ?? await ci.createSource(companyId, { url, label: `Event source · ${new URL(canonicalUrl).hostname}` });
        if (!existing) await repository.updateSourceRegister(source.id, { monitoringState: "collect_once", registerNote: "Registered as the citation for a manually entered event." }, new Date().toISOString());
        const result = await ci.scanSource(source.id);
        return { evidenceId: result?.evidenceId ?? null };
      },
    },
  }));
}
