-- Once pruned, inbox_messages itself is the keep set for events and deliveries.
WITH kept_questions AS MATERIALIZED (
	SELECT user_id, id, answer_id
	FROM inbox_messages
	WHERE kind = 'question' AND about_item_id <> '' AND withdrawn_at = 0
), kept AS (
	SELECT user_id, id FROM kept_questions
	UNION ALL
	SELECT user_id, answer_id FROM kept_questions WHERE answer_id <> 0
)
DELETE FROM inbox_messages AS message
WHERE NOT EXISTS (
	SELECT 1 FROM kept WHERE kept.user_id = message.user_id AND kept.id = message.id
);
--> statement-breakpoint
DELETE FROM work_events AS event
WHERE type IN ('reply.posted', 'thread.archived', 'thread.deleted')
	OR (type = 'answer.posted' AND NOT EXISTS (
		SELECT 1 FROM inbox_messages AS kept
		WHERE kept.user_id = event.user_id AND kept.id = json_extract(event.data, '$.answerId')
	));
--> statement-breakpoint
UPDATE webhooks
SET events = (
	SELECT json_group_array(value ORDER BY key)
	FROM json_each(webhooks.events)
	WHERE value NOT IN ('reply.posted', 'thread.archived', 'thread.deleted')
)
WHERE EXISTS (
	SELECT 1 FROM json_each(webhooks.events)
	WHERE value IN ('reply.posted', 'thread.archived', 'thread.deleted')
);
--> statement-breakpoint
DELETE FROM webhook_deliveries AS delivery
WHERE event IN ('reply.posted', 'thread.archived', 'thread.deleted')
	OR (event = 'answer.posted' AND NOT EXISTS (
		SELECT 1 FROM inbox_messages AS kept
		WHERE kept.user_id = delivery.user_id AND kept.id = json_extract(delivery.body, '$.data.answerId')
	))
	OR EXISTS (
		SELECT 1 FROM webhooks
		WHERE webhooks.user_id = delivery.user_id AND webhooks.id = delivery.webhook_id
			AND events = '[]'
	);
--> statement-breakpoint
DELETE FROM webhooks WHERE events = '[]';
--> statement-breakpoint
ALTER TABLE inbox_messages DROP COLUMN sender;
--> statement-breakpoint
ALTER TABLE inbox_messages DROP COLUMN subject;
--> statement-breakpoint
ALTER TABLE inbox_messages DROP COLUMN link;
--> statement-breakpoint
ALTER TABLE inbox_messages DROP COLUMN read_at;
--> statement-breakpoint
ALTER TABLE inbox_messages DROP COLUMN expires_at;
--> statement-breakpoint
DROP TABLE inbox_thread_reads;
--> statement-breakpoint
DROP TABLE inbox_thread_archives;
