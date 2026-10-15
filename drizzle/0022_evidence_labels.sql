CREATE TABLE IF NOT EXISTS `ci_evidence_labels` (
  `evidence_id` text NOT NULL,
  `label` text NOT NULL,
  `created_at` text NOT NULL,
  PRIMARY KEY (`evidence_id`, `label`),
  FOREIGN KEY (`evidence_id`) REFERENCES `ci_evidence`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ci_evidence_labels_label_idx` ON `ci_evidence_labels` (`label`);
