-- A page that names a company but is not about it: set aside by a person for that company. The evidence itself is untouched.
CREATE TABLE IF NOT EXISTS ci_company_mention_dismissals (
  company_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (company_id, evidence_id)
);
