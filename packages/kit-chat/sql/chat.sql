-- Tables of @tropicalhub/kit-chat. Idempotent: run once, or inside your own migrations. One row per conversation, owned by
-- one person, and one row per turn. A conversation has at most one pending approval pause (pending jsonb). Turns belong to
-- the conversation and are removed with it; (owner_id, reference) makes an inbound message idempotent across the owner.
CREATE TABLE IF NOT EXISTS kit_chat_conversations (
  id text PRIMARY KEY,
  owner_id text NOT NULL,
  channel text NOT NULL,
  channel_ref text,
  assistant_key text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  pending jsonb,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS kit_chat_conversations_channel_ref
  ON kit_chat_conversations (owner_id, channel, channel_ref)
  WHERE channel_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS kit_chat_conversations_owner_updated_idx
  ON kit_chat_conversations (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS kit_chat_turns (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES kit_chat_conversations(id) ON DELETE CASCADE,
  owner_id text NOT NULL,
  seq integer NOT NULL,
  reference text NOT NULL,
  user_text text NOT NULL,
  assistant_text text,
  tool_runs jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL CHECK (status IN ('working', 'complete', 'approval_required', 'failed')),
  error_code text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (conversation_id, seq),
  UNIQUE (owner_id, reference)
);
CREATE INDEX IF NOT EXISTS kit_chat_turns_conversation_seq_idx ON kit_chat_turns (conversation_id, seq);
