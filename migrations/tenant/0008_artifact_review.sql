CREATE TABLE `artifact_comment_anchors` (
	`artifact_id` text NOT NULL,
	`artifact_comment_id` text NOT NULL,
	`path` text NOT NULL,
	`exact` text NOT NULL,
	`prefix` text NOT NULL,
	`suffix` text NOT NULL,
	PRIMARY KEY(`artifact_id`, `artifact_comment_id`)
);
--> statement-breakpoint
CREATE TABLE `artifact_comment_replies` (
	`artifact_id` text NOT NULL,
	`artifact_comment_reply_id` text NOT NULL,
	`artifact_comment_id` text NOT NULL,
	`body` text NOT NULL,
	`author_user_id` text NOT NULL,
	`author_email` text NOT NULL,
	`author_device` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`artifact_id`, `artifact_comment_reply_id`)
);
--> statement-breakpoint
CREATE TABLE `artifact_comments` (
	`artifact_id` text NOT NULL,
	`artifact_comment_id` text NOT NULL,
	`rev` integer NOT NULL,
	`body` text NOT NULL,
	`author_user_id` text NOT NULL,
	`author_email` text NOT NULL,
	`author_device` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`artifact_id`, `artifact_comment_id`)
);
--> statement-breakpoint
CREATE TABLE `artifact_deletions` (
	`artifact_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`keys` text NOT NULL,
	`created_at` integer NOT NULL,
	`released` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `artifact_versions` (
	`artifact_id` text NOT NULL,
	`rev` integer NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`files` text NOT NULL,
	`bytes` integer NOT NULL,
	`last_writer` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`artifact_id`, `rev`)
);
--> statement-breakpoint
ALTER TABLE `artifacts` ADD `artifact_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `artifacts` SET `artifact_id` = lower(hex(randomblob(16)));--> statement-breakpoint
CREATE INDEX `artifact_comments_by_created` ON `artifact_comments` (`artifact_id`,`created_at`,`artifact_comment_id`);--> statement-breakpoint
CREATE INDEX `artifact_comment_replies_by_comment` ON `artifact_comment_replies` (`artifact_id`,`artifact_comment_id`,`created_at`,`artifact_comment_reply_id`);--> statement-breakpoint
CREATE INDEX `artifact_deletions_by_name` ON `artifact_deletions` (`user_id`,`name`,`created_at`);
