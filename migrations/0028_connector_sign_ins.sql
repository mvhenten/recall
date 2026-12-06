ALTER TABLE `oauth_codes` ADD `sign_in_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `oauth_tokens` ADD `sign_in_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Existing credentials carry no code-to-token or token-pair link. Give each its own id.
UPDATE `oauth_codes` SET `sign_in_id` = lower(hex(randomblob(32)));--> statement-breakpoint
UPDATE `oauth_tokens` SET `sign_in_id` = lower(hex(randomblob(32)));
