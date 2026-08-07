ALTER TABLE `ci_companies` ADD COLUMN `validated_fields_json` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE `ci_company_field_suggestions` ADD COLUMN `rejection_reason` text;
--> statement-breakpoint
ALTER TABLE `ci_company_knowledge_candidates` ADD COLUMN `rejection_reason` text;
