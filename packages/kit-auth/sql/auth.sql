-- Tables of @tropicalhub/kit-auth. Idempotent: run it once, or inside your own migrations. Nothing here holds an e-mail address,
-- a network address, a code or a token in the clear.
CREATE TABLE IF NOT EXISTS kit_auth_sessions (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  epoch integer NOT NULL,
  created_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS kit_auth_sessions_account_idx ON kit_auth_sessions (account_id);

CREATE TABLE IF NOT EXISTS kit_auth_codes (
  id text PRIMARY KEY,
  purpose text NOT NULL CHECK (purpose IN ('sign-in', 'password-reset')),
  email_key text NOT NULL,
  browser_hash text NOT NULL,
  account_id text,
  account_epoch integer,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS kit_auth_codes_lookup_idx
  ON kit_auth_codes (email_key, browser_hash, purpose, created_at);
CREATE INDEX IF NOT EXISTS kit_auth_codes_expires_idx ON kit_auth_codes (expires_at);
CREATE INDEX IF NOT EXISTS kit_auth_codes_account_idx ON kit_auth_codes (account_id) WHERE used_at IS NULL;

CREATE TABLE IF NOT EXISTS kit_auth_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action text NOT NULL,
  email_key text NOT NULL,
  network_key text NOT NULL,
  site_key text NOT NULL,
  at timestamptz NOT NULL,
  forgiven boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS kit_auth_attempts_email_idx ON kit_auth_attempts (email_key, action, at);
CREATE INDEX IF NOT EXISTS kit_auth_attempts_site_idx ON kit_auth_attempts (site_key, action, at);
CREATE INDEX IF NOT EXISTS kit_auth_attempts_at_idx ON kit_auth_attempts (at);

-- One row while a password or the sessions of an account are being changed; an abandoned one expires.
CREATE TABLE IF NOT EXISTS kit_auth_locks (
  account_id text PRIMARY KEY,
  holder text NOT NULL,
  expires_at timestamptz NOT NULL
);

-- Invitations (`@tropicalhub/kit-auth/invitations`). The token is only a hash. `account_id` names an account of yours: no foreign
-- key, so the table stands apart from how you keep accounts.
CREATE TABLE IF NOT EXISTS kit_auth_invitations (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  retired_at timestamptz,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS kit_auth_invitations_account_idx ON kit_auth_invitations (account_id) WHERE accepted_at IS NULL AND retired_at IS NULL;
CREATE INDEX IF NOT EXISTS kit_auth_invitations_expires_idx ON kit_auth_invitations (expires_at);

-- Single sign-on (`@tropicalhub/kit-auth/saml`): the sign-ins under way. The browser token is only a hash, and no row names a person.
CREATE TABLE IF NOT EXISTS kit_auth_saml_requests (
  id text PRIMARY KEY,
  browser_hash text NOT NULL,
  return_to text NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  spent_at timestamptz
);
CREATE INDEX IF NOT EXISTS kit_auth_saml_requests_expires_idx ON kit_auth_saml_requests (expires_at);

-- OAuth server (`@tropicalhub/kit-auth/oauth`). Codes and tokens are only hashes. `subject` names an account of yours: no foreign
-- key, so the tables stand apart from how you keep accounts.
CREATE TABLE IF NOT EXISTS kit_auth_oauth_clients (
  id text PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  uri text,
  logo_uri text,
  redirect_uris jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz,
  network text
);
ALTER TABLE kit_auth_oauth_clients ADD COLUMN IF NOT EXISTS network text;
CREATE INDEX IF NOT EXISTS kit_auth_oauth_clients_network_idx ON kit_auth_oauth_clients (network) WHERE kind = 'registered';
CREATE TABLE IF NOT EXISTS kit_auth_oauth_grants (
  id text PRIMARY KEY,
  version integer NOT NULL,
  subject text NOT NULL,
  client_id text NOT NULL,
  scopes jsonb NOT NULL,
  resource text NOT NULL,
  created_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS kit_auth_oauth_grants_subject_idx ON kit_auth_oauth_grants (subject) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS kit_auth_oauth_grants_client_idx ON kit_auth_oauth_grants (client_id);
CREATE TABLE IF NOT EXISTS kit_auth_oauth_codes (
  hash text PRIMARY KEY,
  client_id text NOT NULL,
  subject text NOT NULL,
  redirect_uri text NOT NULL,
  scopes jsonb NOT NULL,
  resource text NOT NULL,
  challenge text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  grant_id text
);
CREATE INDEX IF NOT EXISTS kit_auth_oauth_codes_expires_idx ON kit_auth_oauth_codes (expires_at);
CREATE TABLE IF NOT EXISTS kit_auth_oauth_tokens (
  hash text PRIMARY KEY,
  kind text NOT NULL,
  grant_id text NOT NULL REFERENCES kit_auth_oauth_grants (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS kit_auth_oauth_tokens_grant_idx ON kit_auth_oauth_tokens (grant_id);
CREATE INDEX IF NOT EXISTS kit_auth_oauth_tokens_expires_idx ON kit_auth_oauth_tokens (expires_at);
-- Consent requests that were answered: each can be answered once.
CREATE TABLE IF NOT EXISTS kit_auth_oauth_tickets (
  id text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS kit_auth_oauth_tickets_expires_idx ON kit_auth_oauth_tickets (expires_at);
