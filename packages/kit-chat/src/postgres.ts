// The Postgres store of @tropicalhub/kit-chat. Tables: `sql/chat.sql` (shipped in the package, idempotent). Every write is
// guarded by the conversation version; a pending approval pause is stored as jsonb on the conversation row.
import type { SQL } from "bun";
import type { ChatConversationSummary, ChatToolRun, ChatTurn, ChatTurnStatus } from "./protocol.ts";
import {
  checkSaveVersion,
  type ChatConversation,
  type ChatPending,
  type ChatStore,
} from "./store.ts";

type Row = Record<string, unknown>;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const toJsonbText = (value: unknown): string =>
  JSON.stringify(value).replace(/\\(?:u(?:0000|d[89a-f][0-9a-f]{2})|.)/g, (escape) =>
    /^\\u(?:0000|d)/.test(escape) ? "\\ufffd" : escape,
  );

const toJson = (value: unknown): string | null => (value === null ? null : toJsonbText(value));

const iso = (value: unknown): string =>
  value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();

const jsonValue = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

const CONVERSATION_COLUMNS =
  "id, owner_id, channel, channel_ref, assistant_key, version, pending, created_at, updated_at";
const TURN_COLUMNS =
  "id, conversation_id, seq, reference, user_text, assistant_text, tool_runs, status, error_code, created_at, updated_at";

const toTurn = (row: Row): ChatTurn => ({
  id: row.id as string,
  seq: Number(row.seq),
  reference: row.reference as string,
  userText: row.user_text as string,
  assistantText: (row.assistant_text as string | null) ?? null,
  toolRuns: ((jsonValue(row.tool_runs) as ChatToolRun[] | null) ?? []).map((run) => ({
    callId: run.callId,
    name: run.name,
    outcome: run.outcome,
  })),
  status: row.status as ChatTurnStatus,
  errorCode: (row.error_code as string | null) ?? null,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const toConversation = (row: Row, turns: ChatTurn[]): ChatConversation => ({
  id: row.id as string,
  ownerId: row.owner_id as string,
  channel: row.channel as string,
  channelRef: (row.channel_ref as string | null) ?? null,
  assistantKey: row.assistant_key as string,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
  version: Number(row.version),
  turns,
  pending: (jsonValue(row.pending) as ChatPending | null) ?? null,
});

export function createPostgresChatStore(sql: SQL): ChatStore {
  async function selectTurns(conversationId: string): Promise<ChatTurn[]> {
    const rows = (await sql.unsafe(
      `SELECT ${TURN_COLUMNS} FROM kit_chat_turns WHERE conversation_id = $1 ORDER BY seq ASC`,
      [conversationId],
    )) as Row[];
    return rows.map(toTurn);
  }

  async function writeTurns(
    runner: Pick<SQL, "unsafe">,
    conversation: ChatConversation,
  ): Promise<void> {
    for (const turn of conversation.turns) {
      await runner.unsafe(
        `INSERT INTO kit_chat_turns
          (id, conversation_id, owner_id, seq, reference, user_text, assistant_text, tool_runs, status, error_code, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12)
         ON CONFLICT (id) DO UPDATE SET
           seq = EXCLUDED.seq, reference = EXCLUDED.reference, user_text = EXCLUDED.user_text,
           assistant_text = EXCLUDED.assistant_text, tool_runs = EXCLUDED.tool_runs,
           status = EXCLUDED.status, error_code = EXCLUDED.error_code, updated_at = EXCLUDED.updated_at`,
        [
          turn.id,
          conversation.id,
          conversation.ownerId,
          turn.seq,
          turn.reference,
          turn.userText,
          turn.assistantText,
          toJson(turn.toolRuns),
          turn.status,
          turn.errorCode,
          turn.createdAt,
          turn.updatedAt,
        ],
      );
    }
  }

  return {
    async create(conversation) {
      if (!Number.isInteger(conversation.version) || conversation.version !== 1)
        throw new TypeError("chat store: a new conversation starts at version 1");
      await sql.begin(async (tx) => {
        await tx.unsafe(
          `INSERT INTO kit_chat_conversations (${CONVERSATION_COLUMNS})
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
          [
            conversation.id,
            conversation.ownerId,
            conversation.channel,
            conversation.channelRef,
            conversation.assistantKey,
            conversation.version,
            toJson(conversation.pending),
            conversation.createdAt,
            conversation.updatedAt,
          ],
        );
        await writeTurns(tx, conversation);
      });
    },

    async get(ownerId, id) {
      const rows = (await sql.unsafe(
        `SELECT ${CONVERSATION_COLUMNS} FROM kit_chat_conversations WHERE id = $1 AND owner_id = $2`,
        [id, ownerId],
      )) as Row[];
      const row = rows[0];
      if (!row) return null;
      return toConversation(row, await selectTurns(id));
    },

    async save(conversation, expectedVersion) {
      checkSaveVersion(conversation, expectedVersion);
      return sql.begin(async (tx) => {
        const rows = (await tx.unsafe(
          `UPDATE kit_chat_conversations SET
             channel = $3, channel_ref = $4, assistant_key = $5, version = $6,
             pending = $7::jsonb, updated_at = $8
           WHERE id = $1 AND owner_id = $2 AND version = $9
           RETURNING id`,
          [
            conversation.id,
            conversation.ownerId,
            conversation.channel,
            conversation.channelRef,
            conversation.assistantKey,
            conversation.version,
            toJson(conversation.pending),
            conversation.updatedAt,
            expectedVersion,
          ],
        )) as Row[];
        if (rows.length === 0) return false;
        await writeTurns(tx, conversation);
        return true;
      });
    },

    async list(ownerId, options = {}) {
      const limit = options.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT)
        throw new TypeError(`chat store: limit must be a whole number from 1 to ${MAX_LIMIT}`);
      const rows = (await sql.unsafe(
        `SELECT c.id, c.channel, c.channel_ref, c.assistant_key, c.created_at, c.updated_at, c.version,
           (SELECT count(*)::int FROM kit_chat_turns t WHERE t.conversation_id = c.id) AS turn_count,
           (SELECT COALESCE(t.assistant_text, t.user_text) FROM kit_chat_turns t
             WHERE t.conversation_id = c.id ORDER BY t.seq DESC LIMIT 1) AS last_text
         FROM kit_chat_conversations c
         WHERE c.owner_id = $1
         ORDER BY c.updated_at DESC
         LIMIT $2`,
        [ownerId, limit],
      )) as Row[];
      return rows.map((row): ChatConversationSummary => ({
        id: row.id as string,
        channel: row.channel as string,
        channelRef: (row.channel_ref as string | null) ?? null,
        assistantKey: row.assistant_key as string,
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at),
        version: Number(row.version),
        turnCount: Number(row.turn_count),
        lastText: (row.last_text as string | null) ?? null,
      }));
    },

    async findByChannel(ownerId, channel, channelRef) {
      const rows = (await sql.unsafe(
        `SELECT id FROM kit_chat_conversations
         WHERE owner_id = $1 AND channel = $2 AND channel_ref = $3`,
        [ownerId, channel, channelRef],
      )) as Row[];
      return (rows[0]?.id as string | undefined) ?? null;
    },

    async findByReference(ownerId, reference) {
      const rows = (await sql.unsafe(
        `SELECT t.conversation_id, t.id, t.seq, t.reference, t.user_text, t.assistant_text,
                t.tool_runs, t.status, t.error_code, t.created_at, t.updated_at
         FROM kit_chat_turns t
         WHERE t.owner_id = $1 AND t.reference = $2`,
        [ownerId, reference],
      )) as Row[];
      const row = rows[0];
      return row ? { conversationId: row.conversation_id as string, turn: toTurn(row) } : null;
    },

    async remove(ownerId, id) {
      const rows = (await sql.unsafe(
        "DELETE FROM kit_chat_conversations WHERE id = $1 AND owner_id = $2 RETURNING id",
        [id, ownerId],
      )) as Row[];
      return rows.length > 0;
    },
  };
}
