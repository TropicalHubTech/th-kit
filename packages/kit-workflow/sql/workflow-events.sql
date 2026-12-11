-- Append-only event log of workflow runs. One row per event; (run_id, seq) is the optimistic-concurrency key.
-- Idempotent: safe to run at every boot.
CREATE TABLE IF NOT EXISTS workflow_events (
  run_id text NOT NULL,
  seq integer NOT NULL CHECK (seq > 0),
  type text NOT NULL,
  at timestamptz NOT NULL,
  payload jsonb NOT NULL,
  PRIMARY KEY (run_id, seq)
);

CREATE OR REPLACE FUNCTION workflow_events_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'workflow_events is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS workflow_events_no_update ON workflow_events;
CREATE TRIGGER workflow_events_no_update
  BEFORE UPDATE OR DELETE ON workflow_events
  FOR EACH ROW EXECUTE FUNCTION workflow_events_immutable();

DROP TRIGGER IF EXISTS workflow_events_no_truncate ON workflow_events;
CREATE TRIGGER workflow_events_no_truncate
  BEFORE TRUNCATE ON workflow_events
  FOR EACH STATEMENT EXECUTE FUNCTION workflow_events_immutable();
