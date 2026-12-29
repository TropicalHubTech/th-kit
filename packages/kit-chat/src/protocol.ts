import type { PendingToolApproval, ToolApprovalDecision } from "@tropicalhub/kit-ai";

// The wire vocabulary shared by the server, the headless client and the screens. Pure types: importing this file from a
// browser bundle pulls no runtime dependency.

export type { PendingToolApproval, ToolApprovalDecision };

export const DEFAULT_CHAT_PATH = "/chat";

export type ChatTurnStatus = "working" | "complete" | "approval_required" | "failed";

export interface ChatToolRun {
  callId: string;
  name: string;
  outcome: string;
}

export interface ChatTurn {
  id: string;
  seq: number;
  reference: string;
  userText: string;
  assistantText: string | null;
  toolRuns: readonly ChatToolRun[];
  status: ChatTurnStatus;
  errorCode: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What a client may see of a conversation; the pending resume state stays on the server. */
export interface ChatConversationView {
  id: string;
  channel: string;
  channelRef: string | null;
  assistantKey: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  pending: { approvals: readonly PendingToolApproval[] } | null;
}

export interface ChatConversationSummary {
  id: string;
  channel: string;
  channelRef: string | null;
  assistantKey: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  turnCount: number;
  lastText: string | null;
}

export interface ChatConversationSnapshot {
  conversation: ChatConversationView;
  turns: readonly ChatTurn[];
}

export type ChatEvent =
  | { type: "turn_started"; conversation: ChatConversationView; turn: ChatTurn }
  | { type: "text"; conversationId: string; turnId: string; text: string }
  | { type: "tool"; conversationId: string; turnId: string; run: ChatToolRun }
  | {
      type: "approval_required";
      conversation: ChatConversationView;
      turn: ChatTurn;
      approvals: readonly PendingToolApproval[];
    }
  | { type: "turn_completed"; conversation: ChatConversationView; turn: ChatTurn }
  | { type: "turn_failed"; conversation: ChatConversationView; turn: ChatTurn }
  | { type: "error"; code: ChatErrorCode; detail?: string };

export type ChatErrorCode =
  | "unauthenticated"
  | "not_found"
  | "invalid_input"
  | "approval_pending"
  | "no_pending_approval"
  | "invalid_decision"
  | "conflict"
  | "unavailable";

export interface ChatErrorBody {
  error: { code: ChatErrorCode; detail?: string };
}

export interface ChatSendRequest {
  action: "send";
  conversationId?: string;
  channel?: string;
  channelRef?: string | null;
  text: string;
  reference?: string;
}

export interface ChatDecideRequest {
  action: "decide";
  conversationId: string;
  version: number;
  decisions: readonly ToolApprovalDecision[];
}

export type ChatRequest = ChatSendRequest | ChatDecideRequest;

export const isChatRequest = (value: unknown): value is ChatRequest => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.action === "send") return typeof record.text === "string";
  if (record.action === "decide")
    return typeof record.conversationId === "string" && Array.isArray(record.decisions);
  return false;
};
