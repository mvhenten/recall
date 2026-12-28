import tenant0001 from "../migrations/tenant/0001_tenant.sql";
import tenant0002 from "../migrations/tenant/0002_artifacts.sql";
import tenant0003 from "../migrations/tenant/0003_memories.sql";
import tenant0004 from "../migrations/tenant/0004_memory_indexes.sql";
import tenant0005 from "../migrations/tenant/0005_peeks.sql";
import tenant0006 from "../migrations/tenant/0006_new_caretaker.sql";
import tenant0007 from "../migrations/tenant/0007_inbox_questions.sql";
import tenant0008 from "../migrations/tenant/0008_artifact_review.sql";
import tenant0009 from "../migrations/tenant/0009_work.sql";
import tenant0010 from "../migrations/tenant/0010_inbox_threads.sql";
import tenant0011 from "../migrations/tenant/0011_session_seen.sql";
import tenant0012 from "../migrations/tenant/0012_session_chunks_by_time.sql";
import tenant0013 from "../migrations/tenant/0013_work_no_dates.sql";
import tenant0014 from "../migrations/tenant/0014_item_uris.sql";
import tenant0015 from "../migrations/tenant/0015_work_events.sql";
import tenant0016 from "../migrations/tenant/0016_work_references_by_target.sql";
import tenant0017 from "../migrations/tenant/0017_cover_work_references_by_target.sql";
import tenant0018 from "../migrations/tenant/0018_artifact_version_sessions.sql";
import tenant0019 from "../migrations/tenant/0019_retire_inbox.sql";
import tenant0020 from "../migrations/tenant/0020_retire_board.sql";
import tenant0021 from "../migrations/tenant/0021_podcast_type.sql";
import tenant0022 from "../migrations/tenant/0022_github_movement.sql";
import tenant0023 from "../migrations/tenant/0023_retire_github_movement.sql";
import tenant0024 from "../migrations/tenant/0024_work_assignees.sql";
import tenant0025 from "../migrations/tenant/0025_artifact_form_origins.sql";
import tenant0026 from "../migrations/tenant/0026_record_bytes_and_windows.sql";
import tenant0027 from "../migrations/tenant/0027_drop_deletion_keys.sql";
import type { Migration } from "./durable-migrate";

// What `migrateDurableObject` applies, in order. A tenant migration runs from here and not from
// the journal drizzle-kit writes, so a file this list does not name is applied by nothing;
// `npm run migrations:tenant` fails when the two disagree.
export const TENANT_MIGRATIONS: readonly Migration[] = [
  { name: "0001_tenant", sql: tenant0001 },
  { name: "0002_artifacts", sql: tenant0002 },
  { name: "0003_memories", sql: tenant0003 },
  { name: "0004_memory_indexes", sql: tenant0004 },
  { name: "0005_peeks", sql: tenant0005 },
  { name: "0006_new_caretaker", sql: tenant0006 },
  { name: "0007_inbox_questions", sql: tenant0007 },
  { name: "0008_artifact_review", sql: tenant0008 },
  { name: "0009_work", sql: tenant0009 },
  { name: "0010_inbox_threads", sql: tenant0010 },
  { name: "0011_session_seen", sql: tenant0011 },
  { name: "0012_session_chunks_by_time", sql: tenant0012 },
  { name: "0013_work_no_dates", sql: tenant0013 },
  { name: "0014_item_uris", sql: tenant0014 },
  { name: "0015_work_events", sql: tenant0015 },
  { name: "0016_work_references_by_target", sql: tenant0016 },
  { name: "0017_cover_work_references_by_target", sql: tenant0017 },
  { name: "0018_artifact_version_sessions", sql: tenant0018 },
  { name: "0019_retire_inbox", sql: tenant0019 },
  { name: "0020_retire_board", sql: tenant0020 },
  { name: "0021_podcast_type", sql: tenant0021 },
  { name: "0022_github_movement", sql: tenant0022 },
  { name: "0023_retire_github_movement", sql: tenant0023 },
  { name: "0024_work_assignees", sql: tenant0024 },
  { name: "0025_artifact_form_origins", sql: tenant0025 },
  { name: "0026_record_bytes_and_windows", sql: tenant0026 },
  { name: "0027_drop_deletion_keys", sql: tenant0027 },
];
