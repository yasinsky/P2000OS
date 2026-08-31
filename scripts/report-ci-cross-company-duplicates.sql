-- Read-only audit. Every returned row needs manual review; this query performs no repair.
SELECT
  linked.id AS evidence_id,
  linked.company_id AS evidence_company_id,
  linked_company.name AS evidence_company_name,
  linked.duplicate_of_id,
  duplicate.company_id AS duplicate_company_id,
  duplicate_company.name AS duplicate_company_name,
  linked.normalized_hash,
  linked.retrieved_at
FROM ci_evidence AS linked
JOIN ci_evidence AS duplicate ON duplicate.id = linked.duplicate_of_id
JOIN ci_companies AS linked_company ON linked_company.id = linked.company_id
JOIN ci_companies AS duplicate_company ON duplicate_company.id = duplicate.company_id
WHERE linked.company_id <> duplicate.company_id
ORDER BY linked.retrieved_at, linked.id;
