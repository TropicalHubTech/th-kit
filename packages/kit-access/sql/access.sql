-- Tables of @tropicalhub/kit-access. Idempotent: run it once, or inside your own migrations. Ids and permission names only: no
-- person's name or address is kept here.
CREATE TABLE IF NOT EXISTS kit_access_roles (
  id text PRIMARY KEY,
  name text NOT NULL,
  permissions text[] NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO kit_access_roles (id, name) VALUES ('owner', 'Owner') ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS kit_access_subjects (
  id text PRIMARY KEY,
  is_suspended boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1
);

-- An empty scope_kind means everywhere.
CREATE TABLE IF NOT EXISTS kit_access_assignments (
  subject_id text NOT NULL REFERENCES kit_access_subjects (id),
  role_id text NOT NULL REFERENCES kit_access_roles (id),
  scope_kind text NOT NULL DEFAULT '',
  scope_id text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subject_id, role_id, scope_kind, scope_id),
  CHECK ((scope_kind = '') = (scope_id = '')),
  CHECK (role_id <> 'owner' OR scope_kind = '')
);
CREATE INDEX IF NOT EXISTS kit_access_assignments_role_idx ON kit_access_assignments (role_id);
CREATE INDEX IF NOT EXISTS kit_access_assignments_scope_idx ON kit_access_assignments (scope_kind, scope_id);

CREATE TABLE IF NOT EXISTS kit_access_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL,
  actor_id text,
  action text NOT NULL,
  subject_id text,
  role_id text,
  scope_kind text NOT NULL DEFAULT '',
  scope_id text NOT NULL DEFAULT '',
  added text[] NOT NULL DEFAULT '{}',
  removed text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS kit_access_log_deleted_roles_idx ON kit_access_log (role_id) WHERE action = 'role.deleted';
