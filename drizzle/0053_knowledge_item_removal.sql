-- A person can remove an accepted company-knowledge item (wrong company, outdated, not wanted).
-- Soft removal: the row and its sources stay for audit; every reader skips rows with removed_at set.
ALTER TABLE `ci_company_knowledge_items` ADD COLUMN `removed_at` text;
