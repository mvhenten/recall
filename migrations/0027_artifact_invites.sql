CREATE TABLE `artifact_invites` (
	`artifact_invite_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`artifact_id` text NOT NULL,
	`address` text NOT NULL,
	`invitee_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `artifact_invites_one_per_invitee` ON `artifact_invites` (`artifact_id`,`invitee_user_id`);--> statement-breakpoint
CREATE INDEX `artifact_invites_by_invitee` ON `artifact_invites` (`name`,`invitee_user_id`,`expires_at`);--> statement-breakpoint
CREATE INDEX `artifact_invites_by_artifact` ON `artifact_invites` (`user_id`,`name`);--> statement-breakpoint
CREATE INDEX `artifact_invites_live` ON `artifact_invites` (`artifact_id`,`expires_at`);