CREATE TABLE `work_board_columns` (
	`user_id` text NOT NULL,
	`column_id` text NOT NULL,
	`name` text NOT NULL,
	`holds` text NOT NULL,
	`position` integer NOT NULL,
	`hidden` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `column_id`),
	CONSTRAINT "work_board_columns_holds" CHECK("work_board_columns"."holds" IN ('Open', 'Done'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_board_columns_user_id_name_unique` ON `work_board_columns` (`user_id`,`name`);--> statement-breakpoint
CREATE TABLE `work_change_seq` (
	`user_id` text PRIMARY KEY NOT NULL,
	`seq` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `work_decisions` (
	`user_id` text NOT NULL,
	`question_id` integer NOT NULL,
	`answer_id` integer NOT NULL,
	`item_id` text NOT NULL,
	`note_seq` integer NOT NULL,
	`text` text NOT NULL,
	`author_kind` text NOT NULL,
	`author_id` text NOT NULL,
	`decided_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `question_id`)
);
--> statement-breakpoint
CREATE TABLE `work_driver_grants` (
	`user_id` text NOT NULL,
	`sign_in_id` text NOT NULL,
	`client_id` text NOT NULL,
	`client_name` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `sign_in_id`)
);
--> statement-breakpoint
CREATE TABLE `work_driver_seat` (
	`user_id` text PRIMARY KEY NOT NULL,
	`sign_in_id` text NOT NULL,
	`since` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `work_epic_reviews` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`review_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `work_foremen` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`session_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `work_harness_sign_ins` (
	`user_id` text NOT NULL,
	`sign_in_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `sign_in_id`)
);
--> statement-breakpoint
CREATE TABLE `work_item_columns` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`column_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `work_items` (
	`item_seq` integer PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`statement` text NOT NULL,
	`state` text NOT NULL,
	`reason` text NOT NULL,
	`item_version` integer NOT NULL,
	`last_movement_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "work_items_kind" CHECK("work_items"."kind" IN ('Task', 'Story', 'Epic')),
	CONSTRAINT "work_items_state" CHECK("work_items"."state" IN ('Open', 'Blocked', 'DoneMet', 'DoneDropped')),
	CONSTRAINT "work_items_reason" CHECK("work_items"."state" IN ('Blocked', 'DoneDropped') OR "work_items"."reason" = '')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_items_user_id_item_id_unique` ON `work_items` (`user_id`,`item_id`);--> statement-breakpoint
CREATE TABLE `work_owners` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`party_kind` text NOT NULL,
	`party_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`),
	CONSTRAINT "work_owners_party_kind" CHECK("work_owners"."party_kind" IN ('you', 'session'))
);
--> statement-breakpoint
CREATE TABLE `work_project_items` (
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	`item_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `project_id`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `work_projects` (
	`user_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `project_id`),
	CONSTRAINT "work_projects_dates" CHECK("work_projects"."ends_at" >= "work_projects"."starts_at")
);
--> statement-breakpoint
CREATE TABLE `work_reference_targets` (
	`user_id` text NOT NULL,
	`target_id` text NOT NULL,
	`uri` text NOT NULL,
	`target` text NOT NULL,
	`state` text NOT NULL,
	`read_at` integer NOT NULL,
	`readable` integer NOT NULL,
	PRIMARY KEY(`user_id`, `target_id`)
);
--> statement-breakpoint
CREATE TABLE `work_references` (
	`user_id` text NOT NULL,
	`reference_id` text NOT NULL,
	`item_id` text NOT NULL,
	`type` text NOT NULL,
	`target_id` text NOT NULL,
	`created_by_kind` text NOT NULL,
	`created_by_id` text NOT NULL,
	`client_name` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `reference_id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `work_references_user_id_item_id_type_target_id_unique` ON `work_references` (`user_id`,`item_id`,`type`,`target_id`);--> statement-breakpoint
CREATE TABLE `work_session_bindings` (
	`user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`item_id` text NOT NULL,
	`outcome` text NOT NULL,
	`bound_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `session_id`),
	CONSTRAINT "work_session_bindings_outcome" CHECK("work_session_bindings"."outcome" IN ('Owner', 'Foreman', 'Bound', 'Unknown', 'Done'))
);
--> statement-breakpoint
CREATE TABLE `work_session_credentials` (
	`user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`via_kind` text NOT NULL,
	`credential_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `session_id`)
);
--> statement-breakpoint
CREATE TABLE `work_story_epics` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`epic_item_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `work_task_parents` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`parent_item_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `work_timeline` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`seq` integer NOT NULL,
	`entry` text NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`actor_kind` text NOT NULL,
	`actor_id` text NOT NULL,
	`as_driver` integer NOT NULL,
	`detail` text NOT NULL,
	`at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`, `seq`)
);
--> statement-breakpoint
CREATE INDEX work_session_bindings_by_item ON work_session_bindings (user_id, item_id);
--> statement-breakpoint
CREATE INDEX work_task_parents_by_parent ON work_task_parents (user_id, parent_item_id);
--> statement-breakpoint
CREATE INDEX work_story_epics_by_epic ON work_story_epics (user_id, epic_item_id);
--> statement-breakpoint
CREATE INDEX work_project_items_by_item ON work_project_items (user_id, item_id);
--> statement-breakpoint
CREATE TRIGGER work_task_parents_insert
BEFORE INSERT ON work_task_parents
WHEN EXISTS (
  SELECT 1 FROM work_items
  WHERE user_id = new.user_id AND item_id = new.parent_item_id AND kind = 'Task'
)
BEGIN
  SELECT RAISE(ABORT, 'a task cannot be a parent (S1)');
END;
--> statement-breakpoint
CREATE TRIGGER work_task_parents_update
BEFORE UPDATE OF user_id, parent_item_id ON work_task_parents
WHEN EXISTS (
  SELECT 1 FROM work_items
  WHERE user_id = new.user_id AND item_id = new.parent_item_id AND kind = 'Task'
)
BEGIN
  SELECT RAISE(ABORT, 'a task cannot be a parent (S1)');
END;
--> statement-breakpoint
CREATE VIRTUAL TABLE work_items_fts USING fts5 (
  title,
  statement,
  content = 'work_items',
  content_rowid = 'item_seq',
  tokenize = 'porter unicode61'
);
--> statement-breakpoint
CREATE TRIGGER work_items_fts_insert AFTER INSERT ON work_items BEGIN
  INSERT INTO work_items_fts (rowid, title, statement) VALUES (new.item_seq, new.title, new.statement);
END;
--> statement-breakpoint
CREATE TRIGGER work_items_fts_delete AFTER DELETE ON work_items BEGIN
  INSERT INTO work_items_fts (work_items_fts, rowid, title, statement)
  VALUES ('delete', old.item_seq, old.title, old.statement);
END;
--> statement-breakpoint
CREATE TRIGGER work_items_fts_update AFTER UPDATE OF title, statement ON work_items BEGIN
  INSERT INTO work_items_fts (work_items_fts, rowid, title, statement)
  VALUES ('delete', old.item_seq, old.title, old.statement);
  INSERT INTO work_items_fts (rowid, title, statement) VALUES (new.item_seq, new.title, new.statement);
END;
