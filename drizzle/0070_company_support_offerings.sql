-- What a company's support site lists as products or features, read from its help center. Replaced as a whole when the site is read again.
CREATE TABLE IF NOT EXISTS ci_company_support_offerings (
  company_id TEXT NOT NULL,
  url_key TEXT NOT NULL,
  url TEXT NOT NULL,
  name TEXT NOT NULL,
  articles INTEGER NOT NULL DEFAULT 0,
  site_url TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (company_id, url_key)
);
