CREATE TABLE IF NOT EXISTS `ei_ingestions` (
  `id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `source_type` text NOT NULL CHECK (`source_type` IN ('manual_forward','postmark')),
  `source_checksum` text NOT NULL,
  `source_bytes` integer NOT NULL CHECK (`source_bytes` >= 0),
  `raw_source_text` text NOT NULL,
  `forwarding_sender_raw` text NOT NULL,
  `forwarding_sender_normalized` text NOT NULL,
  `inbound_recipient` text NOT NULL,
  `received_at` text NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('received','preserved','processing','needs_review','quarantined','processed','duplicate','failed')),
  `quarantine_reason` text,
  `failure_code` text,
  `failure_message_safe` text,
  `processing_attempts` integer DEFAULT 0 NOT NULL,
  `last_processing_at` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ei_ingestions_user_source_idx`
  ON `ei_ingestions` (`user_id`,`source_checksum`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_ingestions_status_idx`
  ON `ei_ingestions` (`user_id`,`status`,`received_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_emails` (
  `id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `ingestion_id` text NOT NULL,
  `original_message_id` text,
  `subject_raw` text,
  `subject_normalized` text,
  `sent_at` text,
  `received_at` text NOT NULL,
  `original_sender_name` text,
  `original_sender_email_raw` text,
  `original_sender_email_normalized` text,
  `body_text` text,
  `body_content_hash` text NOT NULL,
  `deduplication_fingerprint` text NOT NULL,
  `parsing_status` text NOT NULL CHECK (`parsing_status` IN ('processed','needs_review','quarantined','duplicate','failed')),
  `overall_confidence` real NOT NULL CHECK (`overall_confidence` BETWEEN 0 AND 1),
  `duplicate_of_email_id` text,
  `has_attachments` integer DEFAULT 0 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`ingestion_id`) REFERENCES `ei_ingestions`(`id`),
  FOREIGN KEY (`duplicate_of_email_id`) REFERENCES `ei_emails`(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ei_emails_ingestion_idx` ON `ei_emails` (`ingestion_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_emails_fingerprint_idx` ON `ei_emails` (`user_id`,`deduplication_fingerprint`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_emails_status_idx` ON `ei_emails` (`user_id`,`parsing_status`,`received_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_emails_sender_idx` ON `ei_emails` (`user_id`,`original_sender_email_normalized`,`sent_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_participants` (
  `id` text PRIMARY KEY NOT NULL,
  `email_id` text NOT NULL,
  `user_id` text NOT NULL,
  `role` text NOT NULL CHECK (`role` IN ('from','to','cc','bcc','reply_to','forwarded_by')),
  `display_name` text,
  `email_raw` text NOT NULL,
  `email_normalized` text NOT NULL,
  `position` integer NOT NULL,
  `confidence` real NOT NULL CHECK (`confidence` BETWEEN 0 AND 1),
  `source` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`email_id`) REFERENCES `ei_emails`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_participants_email_idx` ON `ei_participants` (`email_id`,`role`,`position`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_annotations` (
  `id` text PRIMARY KEY NOT NULL,
  `email_id` text NOT NULL,
  `user_id` text NOT NULL,
  `note_text` text NOT NULL,
  `note_content_hash` text NOT NULL,
  `source` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`email_id`) REFERENCES `ei_emails`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_annotations_email_idx` ON `ei_annotations` (`email_id`,`created_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_field_candidates` (
  `id` text PRIMARY KEY NOT NULL,
  `email_id` text NOT NULL,
  `field_name` text NOT NULL,
  `candidate_value_json` text NOT NULL,
  `confidence` real NOT NULL CHECK (`confidence` BETWEEN 0 AND 1),
  `source` text NOT NULL,
  `is_selected` integer DEFAULT 0 NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`email_id`) REFERENCES `ei_emails`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_candidates_email_idx` ON `ei_field_candidates` (`email_id`,`field_name`,`is_selected`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_corrections` (
  `id` text PRIMARY KEY NOT NULL,
  `email_id` text NOT NULL,
  `user_id` text NOT NULL,
  `field_name` text NOT NULL,
  `old_value_json` text NOT NULL,
  `new_value_json` text NOT NULL,
  `reason` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`email_id`) REFERENCES `ei_emails`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_corrections_email_idx` ON `ei_corrections` (`email_id`,`created_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_processing_jobs` (
  `id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `email_id` text,
  `ingestion_id` text NOT NULL,
  `job_type` text NOT NULL,
  `status` text NOT NULL CHECK (`status` IN ('queued','processing','completed','failed','dead_letter')),
  `attempts` integer DEFAULT 0 NOT NULL,
  `max_attempts` integer DEFAULT 3 NOT NULL,
  `available_at` text NOT NULL,
  `started_at` text,
  `completed_at` text,
  `failure_code` text,
  `failure_message_safe` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  FOREIGN KEY (`email_id`) REFERENCES `ei_emails`(`id`),
  FOREIGN KEY (`ingestion_id`) REFERENCES `ei_ingestions`(`id`)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `ei_jobs_status_idx` ON `ei_processing_jobs` (`status`,`available_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_collections` (
  `id` text PRIMARY KEY NOT NULL,
  `user_id` text NOT NULL,
  `name` text NOT NULL,
  `description` text,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  `updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `ei_collections_user_name_idx` ON `ei_collections` (`user_id`,`name`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `ei_collection_emails` (
  `collection_id` text NOT NULL,
  `email_id` text NOT NULL,
  `added_by` text NOT NULL,
  `created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
  PRIMARY KEY (`collection_id`,`email_id`),
  FOREIGN KEY (`collection_id`) REFERENCES `ei_collections`(`id`),
  FOREIGN KEY (`email_id`) REFERENCES `ei_emails`(`id`)
);
