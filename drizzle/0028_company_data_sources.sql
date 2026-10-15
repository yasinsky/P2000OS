-- Typed data sources per company (website, linkedin, instagram, other), edited as chips on the
-- regulator page. Empty means "derive from the legacy product/social URL lists on read".
ALTER TABLE `ci_companies` ADD COLUMN `data_sources_json` text NOT NULL DEFAULT '[]';
