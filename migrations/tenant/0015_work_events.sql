CREATE TABLE `work_events` (
	`user_id` text NOT NULL,
	`seq` integer NOT NULL,
	`type` text NOT NULL,
	`actor_kind` text NOT NULL,
	`actor_id` text NOT NULL,
	`items` text NOT NULL,
	`threads` text NOT NULL,
	`project_id` text,
	`data` text NOT NULL,
	`sessions` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `seq`)
);
--> statement-breakpoint
ALTER TABLE `work_session_credentials` ADD `provider_session_id` text;