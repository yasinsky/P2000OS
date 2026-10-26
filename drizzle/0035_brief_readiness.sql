-- Freeze the deterministic gate with each output; legacy rows remain unverified.
ALTER TABLE `ci_briefs` ADD COLUMN `readiness_json` text;
