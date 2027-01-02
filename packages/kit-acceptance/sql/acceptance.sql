-- Tables of @tropicalhub/kit-acceptance. Idempotent: run it once, or inside your own migrations. The store never updates
-- or deletes an answer: a new version only stops it from holding. Erasing personal data is up to your own statements.

-- One row per package and record: the version under review and how many answers it has had. Writers lock this row, so the
-- answers and publications of a delivery happen one at a time.
CREATE TABLE IF NOT EXISTS kit_acceptance_deliveries (
  slug text NOT NULL,
  object_type text NOT NULL DEFAULT '',
  record_id text NOT NULL,
  revision integer NOT NULL DEFAULT 0,
  version text,
  commit_hash text,
  published_at timestamptz,
  answers integer NOT NULL DEFAULT 0,
  PRIMARY KEY (slug, object_type, record_id)
);

-- One row per answer. `sequence` is its position in the delivery; `revision` is the publication it answered.
CREATE TABLE IF NOT EXISTS kit_acceptance_decisions (
  slug text NOT NULL,
  object_type text NOT NULL DEFAULT '',
  record_id text NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  revision integer NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved', 'changes_requested')),
  reviewer text NOT NULL,
  comment text NOT NULL,
  version text,
  commit_hash text,
  recorded_at timestamptz NOT NULL,
  PRIMARY KEY (slug, object_type, record_id, sequence),
  FOREIGN KEY (slug, object_type, record_id)
    REFERENCES kit_acceptance_deliveries (slug, object_type, record_id)
);
