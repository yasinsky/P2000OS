import { registrableHost } from "./company-identity";

/**
 * Look-alikes: sites that carry a company's name but are another organisation ("Tangelo" the food-access company and Tangelo the
 * quantum library). A site decided against is remembered for that company, so a later search does not offer it again, and a person
 * can take the decision back. Remembered by site (registrable host), not by page: the whole site is the other organisation.
 */

export interface Lookalike { companyId: string; host: string; url: string; reason: string; decidedBy: "auto" | "person"; createdAt: string }

type Row = { company_id: string; host: string; url: string; reason: string; decided_by: string; created_at: string };

const fromRow = (row: Row): Lookalike => ({ companyId: row.company_id, host: row.host, url: row.url, reason: row.reason, decidedBy: row.decided_by === "person" ? "person" : "auto", createdAt: row.created_at });

export class D1LookalikeStore {
  constructor(private readonly db: D1Database) {}

  /** Empty when the table is not there yet (a deploy that runs before its migration): nothing is remembered, nothing breaks. */
  async list(companyId: string): Promise<Lookalike[]> {
    try {
      const { results } = await this.db.prepare("SELECT * FROM ci_company_lookalikes WHERE company_id = ? ORDER BY created_at DESC").bind(companyId).all<Row>();
      return results.map(fromRow);
    } catch { return []; }
  }

  /** A person's decision outranks the check's: it replaces an automatic one, and an automatic one never replaces a person's. */
  async remember(input: { companyId: string; url: string; reason: string; decidedBy: "auto" | "person"; now: string }): Promise<void> {
    const host = registrableHost(input.url);
    if (!host) return;
    try {
      await this.db.prepare(`
        INSERT INTO ci_company_lookalikes (company_id, host, url, reason, decided_by, created_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (company_id, host) DO UPDATE SET url = excluded.url, reason = excluded.reason, decided_by = excluded.decided_by, created_at = excluded.created_at
        WHERE excluded.decided_by = 'person' OR ci_company_lookalikes.decided_by = 'auto'
      `).bind(input.companyId, host, input.url, input.reason.slice(0, 300), input.decidedBy, input.now).run();
    } catch { /* the memory is a convenience: a failed write must not fail the search */ }
  }

  async forget(companyId: string, url: string): Promise<void> {
    const host = registrableHost(url);
    if (!host) return;
    await this.db.prepare("DELETE FROM ci_company_lookalikes WHERE company_id = ? AND host = ?").bind(companyId, host).run().catch(() => undefined);
  }
}
