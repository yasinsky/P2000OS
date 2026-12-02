-- Company identity: other names a company is known by (a brand it has since renamed, a product line) and other domains it owns.
-- Everything attributed to a company by its name or its website (discovery's own-domain rule, matching a file or email to a company,
-- the source register's "official" test) now also counts these. Additive and forward-only.
ALTER TABLE `ci_companies` ADD `aliases_json` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ci_companies` ADD `owned_domains_json` text DEFAULT '[]' NOT NULL;
