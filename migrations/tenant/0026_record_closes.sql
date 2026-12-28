ALTER TABLE `session_records` ADD `closes` integer DEFAULT true;
--> statement-breakpoint
-- A file of turns is only ever sent in whole lines. A tool output can end part way through one, and
-- only its objects say so, which the next append reads.
UPDATE `session_records` SET `closes` = NULL WHERE `file` LIKE 'tool-results.%';
