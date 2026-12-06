WITH item_targets AS (
  SELECT user_id,
         json_extract(target, '$.itemId') AS item_id,
         json_extract(target, '$.uri') AS uri
  FROM work_reference_targets
  WHERE json_extract(target, '$.target') = 'Item'
)
INSERT INTO work_reference_targets (user_id, target_id, target)
SELECT user_id, item_id, json_object(
  'target', 'Item', 'itemId', item_id,
  'uri', substr(MIN(uri), 1, instr(MIN(uri), '/dashboard/work/items/') - 1) || '/items/' || item_id
)
FROM item_targets
GROUP BY user_id, item_id;
--> statement-breakpoint
UPDATE work_references AS reference
SET target_id = json_extract(source.target, '$.itemId')
FROM work_reference_targets AS source
WHERE reference.user_id = source.user_id
  AND reference.target_id = source.target_id
  AND json_extract(source.target, '$.target') = 'Item'
  AND source.target_id <> json_extract(source.target, '$.itemId');
--> statement-breakpoint
DELETE FROM work_reference_targets
WHERE json_extract(target, '$.target') = 'Item'
  AND target_id <> json_extract(target, '$.itemId');
--> statement-breakpoint
UPDATE work_timeline
SET detail = json_set(
  detail,
  '$.reference.target.uri',
  substr(json_extract(detail, '$.reference.target.uri'), 1,
    instr(json_extract(detail, '$.reference.target.uri'), '/dashboard/work/items/') - 1)
  || '/items/' || json_extract(detail, '$.reference.target.itemId')
)
WHERE entry = 'Reference'
  AND json_extract(detail, '$.reference.target.target') = 'Item'
  AND instr(json_extract(detail, '$.reference.target.uri'), '/dashboard/work/items/') > 0;
