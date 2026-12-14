-- Hand-written: drizzle-kit writes this change as a drop, which `npm run migrations:tenant` refuses.
-- One table holds the assignee of every kind. The row each card shows today wins: a story's foreman,
-- a task's or an epic's owner. Any other row becomes the assignee only of an item with none.
CREATE TABLE `work_assignees` (
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`party_kind` text NOT NULL,
	`party_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `item_id`),
	CONSTRAINT "work_assignees_party_kind" CHECK("work_assignees"."party_kind" IN ('you', 'session'))
);
--> statement-breakpoint
INSERT INTO `work_assignees` SELECT f.user_id, f.item_id, 'session', f.session_id
  FROM `work_foremen` f JOIN `work_items` i USING (user_id, item_id) WHERE i.kind = 'Story';
--> statement-breakpoint
INSERT INTO `work_assignees` SELECT o.user_id, o.item_id, o.party_kind, o.party_id
  FROM `work_owners` o JOIN `work_items` i USING (user_id, item_id) WHERE i.kind <> 'Story';
--> statement-breakpoint
INSERT OR IGNORE INTO `work_assignees` SELECT user_id, item_id, 'session', session_id FROM `work_foremen`;
--> statement-breakpoint
INSERT OR IGNORE INTO `work_assignees` SELECT user_id, item_id, party_kind, party_id FROM `work_owners`;
--> statement-breakpoint
DROP TABLE `work_foremen`;
--> statement-breakpoint
DROP TABLE `work_owners`;
--> statement-breakpoint
-- Owner and Foreman bind outcomes become Assignee. The CHECK changes, so the table is rebuilt and
-- its hand-written index from 0009_work.sql is created again.
CREATE TABLE `__new_work_session_bindings` (
	`user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`item_id` text NOT NULL,
	`outcome` text NOT NULL,
	`bound_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `session_id`),
	CONSTRAINT "work_session_bindings_outcome" CHECK("__new_work_session_bindings"."outcome" IN ('Assignee', 'Bound', 'Unknown', 'Done'))
);
--> statement-breakpoint
INSERT INTO `__new_work_session_bindings`
  SELECT user_id, session_id, item_id, CASE WHEN outcome IN ('Owner', 'Foreman') THEN 'Assignee' ELSE outcome END, bound_at
  FROM `work_session_bindings`;
--> statement-breakpoint
DROP TABLE `work_session_bindings`;
--> statement-breakpoint
ALTER TABLE `__new_work_session_bindings` RENAME TO `work_session_bindings`;
--> statement-breakpoint
CREATE INDEX work_session_bindings_by_item ON work_session_bindings (user_id, item_id);
--> statement-breakpoint
-- Assignment entries: a null from becomes None, Owner becomes its party, Foreman becomes a Session
-- party. One statement per case, so each json_set takes a json function result or -> and stores an
-- object rather than a string.
UPDATE `work_timeline` SET detail = json_set(detail, '$.from', json_object('kind', 'None'))
  WHERE entry = 'Assignment' AND json_extract(detail, '$.from') IS NULL;
--> statement-breakpoint
UPDATE `work_timeline` SET detail = json_set(detail, '$.from', detail -> '$.from.owner')
  WHERE entry = 'Assignment' AND json_extract(detail, '$.from.kind') = 'Owner';
--> statement-breakpoint
UPDATE `work_timeline` SET detail = json_set(detail, '$.from', json_object('kind', 'Session', 'sessionId', json_extract(detail, '$.from.sessionId')))
  WHERE entry = 'Assignment' AND json_extract(detail, '$.from.kind') = 'Foreman';
--> statement-breakpoint
UPDATE `work_timeline` SET detail = json_set(detail, '$.to', detail -> '$.to.owner')
  WHERE entry = 'Assignment' AND json_extract(detail, '$.to.kind') = 'Owner';
--> statement-breakpoint
UPDATE `work_timeline` SET detail = json_set(detail, '$.to', json_object('kind', 'Session', 'sessionId', json_extract(detail, '$.to.sessionId')))
  WHERE entry = 'Assignment' AND json_extract(detail, '$.to.kind') = 'Foreman';
--> statement-breakpoint
UPDATE `work_timeline` SET detail = json_set(detail, '$.became', 'Assignee')
  WHERE entry = 'Bind' AND json_extract(detail, '$.became') IN ('Owner', 'Foreman');
