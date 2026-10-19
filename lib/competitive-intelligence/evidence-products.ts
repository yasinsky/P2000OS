/**
 * Evidence lifecycle (framework D7, plan section 4.5). When a signal, event, knowledge
 * item or dossier version is applied, the evidence that fed it is marked processed and
 * linked to the product. Evidence itself is never modified; the mark lives in the
 * workflow state and the link table, and repeating it is a no-op.
 */

export const CI_EVIDENCE_PRODUCT_TYPES = [
  "signal",
  "event",
  "knowledge_item",
  "dossier",
  "profile_revision",
] as const;
export type CiEvidenceProductType = (typeof CI_EVIDENCE_PRODUCT_TYPES)[number];

export interface CiEvidenceProduct {
  type: CiEvidenceProductType;
  id: string;
}

export interface CiEvidenceProductLink extends CiEvidenceProduct {
  evidenceId: string;
  createdAt: string;
}

export function isEvidenceProductType(value: unknown): value is CiEvidenceProductType {
  return typeof value === "string" && (CI_EVIDENCE_PRODUCT_TYPES as readonly string[]).includes(value);
}

export const MARK_PROCESSED_WORKFLOW_SQL = `
  INSERT INTO ci_evidence_workflow_state (evidence_id, processed_at, updated_at)
  VALUES (?, ?, ?)
  ON CONFLICT(evidence_id) DO UPDATE SET
    processed_at = COALESCE(ci_evidence_workflow_state.processed_at, excluded.processed_at),
    updated_at = excluded.updated_at
`;

export const MARK_PROCESSED_PRODUCT_SQL = `
  INSERT OR IGNORE INTO ci_evidence_products (evidence_id, product_type, product_id, created_at)
  VALUES (?, ?, ?, ?)
`;

/** Pure: the statements that mark evidence processed for one product. Duplicate ids collapse. */
export function markProcessedStatements(
  evidenceIds: string[],
  product: CiEvidenceProduct,
  now: string,
): Array<{ sql: string; params: string[] }> {
  if (!isEvidenceProductType(product.type)) {
    throw new Error(`Unknown evidence product type: ${String(product.type)}`);
  }
  if (!product.id) throw new Error("An evidence product needs an id.");
  const ids = [...new Set(evidenceIds.filter(Boolean))];
  return ids.flatMap((evidenceId) => [
    { sql: MARK_PROCESSED_WORKFLOW_SQL, params: [evidenceId, now, now] },
    { sql: MARK_PROCESSED_PRODUCT_SQL, params: [evidenceId, product.type, product.id, now] },
  ]);
}

export interface EvidenceProductStore {
  markEvidenceProcessed(evidenceIds: string[], product: CiEvidenceProduct, now: string): Promise<unknown>;
}

/** Marks evidence processed and links it to the product. Idempotent: the first processed_at is kept. */
export async function markProcessed(
  repository: EvidenceProductStore,
  evidenceIds: string[],
  product: CiEvidenceProduct,
  now: Date = new Date(),
) {
  const ids = [...new Set(evidenceIds.filter(Boolean))];
  if (!ids.length) return { evidenceIds: ids, product };
  await repository.markEvidenceProcessed(ids, product, now.toISOString());
  return { evidenceIds: ids, product };
}
