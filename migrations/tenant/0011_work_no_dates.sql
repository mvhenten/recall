-- The PM layer keeps no planning dates. `starts_at` and `ends_at` sit in a CHECK, which blocks
-- `DROP COLUMN`, so work_projects is copied; it carries no index, trigger or foreign key for the
-- drop to take with it.
DROP TABLE `work_epic_reviews`;--> statement-breakpoint
UPDATE `work_timeline` SET `detail` = json_set(`detail`, '$.oldValue', NULL, '$.newValue', NULL)
WHERE `entry` = 'Edit' AND json_extract(`detail`, '$.field') = 'reviewAt';--> statement-breakpoint
CREATE TABLE `__new_work_projects` (
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `project_id`)
);
--> statement-breakpoint
INSERT INTO `__new_work_projects`("user_id", "project_id", "name", "state", "created_at") SELECT "user_id", "project_id", "name", "state", "created_at" FROM `work_projects`;--> statement-breakpoint
DROP TABLE `work_projects`;--> statement-breakpoint
ALTER TABLE `__new_work_projects` RENAME TO `work_projects`;
