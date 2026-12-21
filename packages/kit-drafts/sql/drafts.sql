-- Table of @tropicalhub/kit-drafts. Idempotent: run it once, or inside your own migrations. What each person typed and has not sent, so
-- it follows them to another browser. One row per person and key; the browser that wrote last wins. Kept for 30 days after the last
-- write, then `purge()` takes it away. Only its owner ever reads it. `owner_id` may be `uuid` (with a foreign key of yours) instead
-- of `text`: give `createPostgresDraftRepository` the name of your table.
CREATE TABLE IF NOT EXISTS kit_drafts (
  owner_id text NOT NULL,
  key text NOT NULL,
  form_values jsonb NOT NULL,
  base_values jsonb,
  saved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (owner_id, key)
);
CREATE INDEX IF NOT EXISTS kit_drafts_expires_idx ON kit_drafts (expires_at);
