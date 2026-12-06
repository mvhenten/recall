DROP INDEX `work_references_by_target`;--> statement-breakpoint
CREATE INDEX `work_references_by_target` ON `work_references` (`user_id`,`type`,`target_id`,`item_id`);