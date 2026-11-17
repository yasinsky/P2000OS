-- Event claim identity (page-understanding plan, phase 6). Additive and forward-only.
-- claim_key: type plus the significant words of the description (lib/competitive-intelligence/claim-key.ts).
-- relation: 'new' or 'update' (a similar claim already stored well apart in time); related_event_id points at it.
-- Existing rows keep NULL and are compared by description at extraction time.

ALTER TABLE `ci_events` ADD COLUMN `claim_key` text;
--> statement-breakpoint
ALTER TABLE `ci_events` ADD COLUMN `relation` text CHECK (`relation` IS NULL OR `relation` IN ('new','update'));
--> statement-breakpoint
ALTER TABLE `ci_events` ADD COLUMN `related_event_id` text REFERENCES `ci_events`(`id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_events_claim_idx` ON `ci_events` (`company_id`, `claim_key`);
