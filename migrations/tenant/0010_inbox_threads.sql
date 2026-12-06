CREATE TABLE `inbox_thread_reads` (
	`user_id` text NOT NULL,
	`question_id` integer NOT NULL,
	`reader_kind` text NOT NULL,
	`reader_id` text NOT NULL,
	`read_through` integer NOT NULL,
	PRIMARY KEY(`user_id`, `question_id`, `reader_kind`, `reader_id`)
);
--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `answer_id` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `party_kind` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `party_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `author_kind` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `author_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `target_kind` text DEFAULT 'you' NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `target_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `about_item_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `withdrawn_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint

-- The existing thread read orders retained replies by ascending inbox id.
UPDATE `inbox_messages` AS question
SET `answer_id` = COALESCE((
	SELECT MIN(reply.id)
	FROM `inbox_messages` AS reply
	WHERE reply.user_id = question.user_id
		AND reply.reply_to = question.id
), 0),
	`party_kind` = 'session',
	`party_id` = question.session_id
WHERE question.kind = 'question';
--> statement-breakpoint
CREATE TABLE `inbox_thread_archives` (
	`user_id` text NOT NULL,
	`question_id` integer NOT NULL,
	`reader_kind` text NOT NULL,
	`reader_id` text NOT NULL,
	`archived_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `question_id`, `reader_kind`, `reader_id`)
);
--> statement-breakpoint
ALTER TABLE `inbox_messages` ADD `options` text DEFAULT '[]' NOT NULL;
