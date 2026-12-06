-- SQLite requires a table rebuild to add an expression default. Existing credentials carry
-- no code-to-token or token-pair link, so each gets its own id. The default also covers writes
-- from the old Worker between applying this migration and deploying the new Worker.
CREATE TABLE `new_oauth_codes` (
  `code_sha256` text PRIMARY KEY NOT NULL,
  `client_id` text NOT NULL,
  `user_id` text NOT NULL,
  `sign_in_id` text DEFAULT (lower(hex(randomblob(32)))) NOT NULL,
  `redirect_uri` text NOT NULL,
  `code_challenge` text NOT NULL,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL
);--> statement-breakpoint
INSERT INTO `new_oauth_codes` (code_sha256, client_id, user_id, redirect_uri, code_challenge, created_at, expires_at)
SELECT code_sha256, client_id, user_id, redirect_uri, code_challenge, created_at, expires_at FROM `oauth_codes`;--> statement-breakpoint
DROP TABLE `oauth_codes`;--> statement-breakpoint
ALTER TABLE `new_oauth_codes` RENAME TO `oauth_codes`;--> statement-breakpoint
CREATE INDEX oauth_codes_by_expiry ON oauth_codes (expires_at);--> statement-breakpoint

CREATE TABLE `new_oauth_tokens` (
  `token_sha256` text PRIMARY KEY NOT NULL,
  `client_id` text NOT NULL,
  `user_id` text NOT NULL,
  `sign_in_id` text DEFAULT (lower(hex(randomblob(32)))) NOT NULL,
  `kind` text NOT NULL,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL
);--> statement-breakpoint
INSERT INTO `new_oauth_tokens` (token_sha256, client_id, user_id, kind, created_at, expires_at)
SELECT token_sha256, client_id, user_id, kind, created_at, expires_at FROM `oauth_tokens`;--> statement-breakpoint
DROP TABLE `oauth_tokens`;--> statement-breakpoint
ALTER TABLE `new_oauth_tokens` RENAME TO `oauth_tokens`;--> statement-breakpoint
CREATE INDEX oauth_tokens_by_expiry ON oauth_tokens (expires_at);--> statement-breakpoint
CREATE INDEX oauth_tokens_by_client ON oauth_tokens (client_id);--> statement-breakpoint
CREATE INDEX oauth_tokens_by_user ON oauth_tokens (user_id);
