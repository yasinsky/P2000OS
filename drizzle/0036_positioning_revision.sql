-- Guards positioning writes against an axis change, including a change back to an earlier pair.
ALTER TABLE `ci_positioning_axes` ADD COLUMN `revision` text NOT NULL DEFAULT 'legacy';
