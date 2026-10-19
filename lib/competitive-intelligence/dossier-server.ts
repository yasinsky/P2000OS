import { getServerAiRouter } from "../ai-routing/service";
import { D1DossierRepository } from "./dossier-repository";
import { DossierService } from "./dossier-service";
import { getCiRepository } from "./repository";

// Server wiring: the D1 binding and the server AI router. Kept apart from the
// service so tests can construct it with a Miniflare database and a fake router.

export function getDossierRepository() {
  const ci = getCiRepository();
  return new D1DossierRepository(ci.db, ci);
}

export function getDossierService() {
  const ci = getCiRepository();
  return new DossierService({ ci, dossiers: new D1DossierRepository(ci.db, ci), resolveRouter: getServerAiRouter });
}
