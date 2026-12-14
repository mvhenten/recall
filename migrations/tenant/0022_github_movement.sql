CREATE TABLE `github_hooks` (
	`user_id` text PRIMARY KEY NOT NULL,
	`secret` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `work_pull_merges` (
	`user_id` text NOT NULL,
	`target_id` text NOT NULL,
	`merge_sha` text NOT NULL,
	PRIMARY KEY(`user_id`, `target_id`)
);
--> statement-breakpoint
CREATE INDEX `work_pull_merges_by_sha` ON `work_pull_merges` (`user_id`,`merge_sha`);--> statement-breakpoint
-- Hand-written: drizzle-kit cannot write an expression index. A GitHub delivery matches a target by
-- its lowercased URI, because GitHub owner and repository names are case-insensitive.
CREATE INDEX `work_reference_targets_by_uri` ON `work_reference_targets` (`user_id`, lower(json_extract(`target`, '$.uri')));
