-- Append-only transcript of workflow runs: what each model call was asked and answered, each tool run, the context locked at the
-- start and the labels that arrive later. One row per entry; (run_id, seq) orders them and scope isolates them.
-- Idempotent: safe to run at every boot.
CREATE TABLE IF NOT EXISTS workflow_transcript (
  run_id text NOT NULL,
  seq integer NOT NULL CHECK (seq > 0),
  scope text NOT NULL,
  type text NOT NULL,
  at timestamptz NOT NULL,
  entry jsonb NOT NULL,
  PRIMARY KEY (run_id, seq)
);

CREATE INDEX IF NOT EXISTS workflow_transcript_scope ON workflow_transcript (scope, run_id);

CREATE OR REPLACE FUNCTION workflow_transcript_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'workflow_transcript is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS workflow_transcript_no_update ON workflow_transcript;
CREATE TRIGGER workflow_transcript_no_update
  BEFORE UPDATE OR DELETE ON workflow_transcript
  FOR EACH ROW EXECUTE FUNCTION workflow_transcript_immutable();

DROP TRIGGER IF EXISTS workflow_transcript_no_truncate ON workflow_transcript;
CREATE TRIGGER workflow_transcript_no_truncate
  BEFORE TRUNCATE ON workflow_transcript
  FOR EACH STATEMENT EXECUTE FUNCTION workflow_transcript_immutable();
