-- `podcast` joins the artifact types. The type sits in a CHECK, which SQLite cannot alter, so the
-- table is copied with artifact_seq kept: artifacts_fts addresses each row by it, so the search
-- index stays valid. The drop takes both indexes and the three artifacts_fts triggers, which are
-- created again after the rename.
CREATE TABLE `__new_artifacts` (
  artifact_seq INTEGER PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  rev INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('site', 'document', 'audio', 'podcast')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  read_perm TEXT NOT NULL CHECK (read_perm IN ('private', 'account')),
  write_perm TEXT NOT NULL CHECK (write_perm IN ('owner', 'account')),
  entry_path TEXT NOT NULL,
  files TEXT NOT NULL,
  file_count INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_writer TEXT NOT NULL,
  artifact_id TEXT DEFAULT '' NOT NULL,
  UNIQUE (user_id, name)
);
--> statement-breakpoint
INSERT INTO `__new_artifacts` (artifact_seq, user_id, name, rev, type, title, description, read_perm, write_perm, entry_path, files, file_count, bytes, created_at, updated_at, last_writer, artifact_id)
SELECT artifact_seq, user_id, name, rev, type, title, description, read_perm, write_perm, entry_path, files, file_count, bytes, created_at, updated_at, last_writer, artifact_id FROM `artifacts`;
--> statement-breakpoint
DROP TABLE `artifacts`;
--> statement-breakpoint
ALTER TABLE `__new_artifacts` RENAME TO `artifacts`;
--> statement-breakpoint
CREATE INDEX artifacts_by_updated ON artifacts (user_id, updated_at DESC, name);
--> statement-breakpoint
CREATE INDEX artifacts_by_bytes ON artifacts (user_id, bytes DESC, name);
--> statement-breakpoint
CREATE TRIGGER artifacts_fts_insert AFTER INSERT ON artifacts BEGIN
  INSERT INTO artifacts_fts (rowid, name, title, description)
  VALUES (new.artifact_seq, new.name, new.title, new.description);
END;
--> statement-breakpoint
CREATE TRIGGER artifacts_fts_delete AFTER DELETE ON artifacts BEGIN
  INSERT INTO artifacts_fts (artifacts_fts, rowid, name, title, description)
  VALUES ('delete', old.artifact_seq, old.name, old.title, old.description);
END;
--> statement-breakpoint
CREATE TRIGGER artifacts_fts_update AFTER UPDATE OF name, title, description ON artifacts BEGIN
  INSERT INTO artifacts_fts (artifacts_fts, rowid, name, title, description)
  VALUES ('delete', old.artifact_seq, old.name, old.title, old.description);
  INSERT INTO artifacts_fts (rowid, name, title, description)
  VALUES (new.artifact_seq, new.name, new.title, new.description);
END;
