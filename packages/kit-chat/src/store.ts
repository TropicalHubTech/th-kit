import type { AnswerResumeState, PendingToolApproval } from "@tropicalhub/kit-ai";
import type { ChatConversationSummary, ChatConversationView, ChatTurn } from "./protocol.ts";

// A conversation is owned by one person, belongs to one assistant and carries its turns and at most one pending approval
// pause. The store never widens access: every read and write carries the owner, and another owner's id answers null.

export interface ChatPending {
  turnId: string;
  approvals: readonly PendingToolApproval[];
  /** Opaque kit-ai state kept on the server only; never sent to the client. */
  resume: AnswerResumeState;
}

export interface ChatConversation {
  id: string;
  ownerId: string;
  channel: string;
  channelRef: string | null;
  assistantKey: string;
  createdAt: string;
  updatedAt: string;
  /** Bumped on every save; save writes only when the stored row is still at `expectedVersion`. */
  version: number;
  turns: ChatTurn[];
  pending: ChatPending | null;
}

export interface ChatStore {
  /** Creates a conversation with `version: 1`; a repeated id or channel reference throws. */
  create(conversation: ChatConversation): Promise<void>;
  /** Null when the conversation does not exist or belongs to somebody else. */
  get(ownerId: string, id: string): Promise<ChatConversation | null>;
  /**
   * Writes the snapshot only when the stored version is `expectedVersion` and the owner matches. The caller sets
   * `conversation.version = expectedVersion + 1` before calling. Returns false when the version moved.
   */
  save(conversation: ChatConversation, expectedVersion: number): Promise<boolean>;
  list(ownerId: string, options?: { limit?: number }): Promise<ChatConversationSummary[]>;
  /** The conversation bound to an external channel thread (Slack, mail, ticket) for this owner. */
  findByChannel(ownerId: string, channel: string, channelRef: string): Promise<string | null>;
  /** The turn with this reference for this owner, for idempotent sends. */
  findByReference(
    ownerId: string,
    reference: string,
  ): Promise<{ conversationId: string; turn: ChatTurn } | null>;
  remove(ownerId: string, id: string): Promise<boolean>;
}

export const checkSaveVersion = (conversation: ChatConversation, expectedVersion: number): void => {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1)
    throw new TypeError("save: expectedVersion must be a whole number, 1 or more");
  if (!Number.isInteger(conversation.version) || conversation.version !== expectedVersion + 1)
    throw new TypeError(
      "save: set conversation.version to expectedVersion + 1 before saving the snapshot",
    );
};

export function conversationView(conversation: ChatConversation): ChatConversationView {
  return {
    id: conversation.id,
    channel: conversation.channel,
    channelRef: conversation.channelRef,
    assistantKey: conversation.assistantKey,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    version: conversation.version,
    pending: conversation.pending ? { approvals: conversation.pending.approvals } : null,
  };
}

export function summaryOf(conversation: ChatConversation): ChatConversationSummary {
  const last = conversation.turns.toSorted((a, b) => b.seq - a.seq)[0];
  return {
    id: conversation.id,
    channel: conversation.channel,
    channelRef: conversation.channelRef,
    assistantKey: conversation.assistantKey,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    version: conversation.version,
    turnCount: conversation.turns.length,
    lastText: last ? (last.assistantText ?? last.userText) : null,
  };
}
