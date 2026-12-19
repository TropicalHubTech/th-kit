-- Table of @tropicalhub/kit-upload. Idempotent: run it once, or inside your own migrations. Only what is on its way, and for a while
-- what has just arrived: the files themselves belong to the tables of the application.
CREATE TABLE IF NOT EXISTS kit_uploads (
  id uuid PRIMARY KEY,
  kind text NOT NULL,
  owner_id text NOT NULL,
  file_id text NOT NULL,
  name text NOT NULL,
  input jsonb,
  size bigint NOT NULL CHECK (size >= 0),
  -- How many bytes are safe in the file store.
  received bigint NOT NULL DEFAULT 0 CHECK (received BETWEEN 0 AND size),
  handle text,
  is_direct boolean NOT NULL DEFAULT false,
  metadata text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'receiving' CHECK (status IN ('receiving', 'done')),
  result jsonb,
  expires_at timestamptz NOT NULL,
  -- One writer at a time.
  lease_token uuid,
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS kit_uploads_owner_idx ON kit_uploads (owner_id) WHERE status = 'receiving';
CREATE INDEX IF NOT EXISTS kit_uploads_expires_idx ON kit_uploads (expires_at);
