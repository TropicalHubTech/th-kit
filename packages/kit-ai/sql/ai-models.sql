-- @tropicalhub/kit-ai model catalog: the last good list of each declared provider. Run once (idempotent). No key is stored.
CREATE TABLE IF NOT EXISTS ai_model_lists (
  key text PRIMARY KEY, -- provider name, driver and address
  models jsonb NOT NULL,
  fetched_at timestamptz NOT NULL
);
