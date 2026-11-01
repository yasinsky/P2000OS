-- A person's time-limited approval to capture one host without the robots check.
ALTER TABLE `ci_host_access` ADD COLUMN `override_until` integer;
