CREATE TABLE `artifact_version_sessions` (
	`artifact_id` text NOT NULL,
	`rev` integer NOT NULL,
	`session_id` text NOT NULL,
	PRIMARY KEY(`artifact_id`, `rev`)
);
--> statement-breakpoint
CREATE INDEX `artifact_version_sessions_session` ON `artifact_version_sessions` (`session_id`);