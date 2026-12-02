-- A person's statement that other organisations share this company's name (a library, a charity, a company in another field).
-- When set, a match by name alone is not enough: attribution, mentions and source identity ask for something more than the name.
-- Additive and forward-only.
ALTER TABLE `ci_companies` ADD `name_shared` integer DEFAULT 0 NOT NULL;
