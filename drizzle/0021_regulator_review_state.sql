ALTER TABLE `ci_evidence_workflow_state` ADD COLUMN `review_status` text DEFAULT 'new' NOT NULL
  CHECK (`review_status` IN ('new','under_review','assessed','archived'));
--> statement-breakpoint
ALTER TABLE `ci_evidence_workflow_state` ADD COLUMN `impact` text
  CHECK (`impact` IS NULL OR `impact` IN ('high','medium','low'));
