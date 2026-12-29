import {
  answer,
  checkApprovalDecisions,
  resumeAnswer,
  ToolApprovalError,
  type AiProvider,
  type AnswerDeps,
  type AnswerResult,
  type Assistant,
  type CostLedger,
  type HistoryTurn,
  type LoopToolRun,
  type PendingToolApproval,
  type Pricing,
  type ToolApprovalDecision,
  type ToolContext,
} from "@tropicalhub/kit-ai";
import type {
  ChatConversationSnapshot,
  ChatConversationSummary,
  ChatConversationView,
  ChatErrorCode,
  ChatEvent,
  ChatToolRun,
  ChatTurn,
} from "./protocol.ts";
import { conversationView, type ChatConversation, type ChatStore } from "./store.ts";

export class ChatError extends Error {
  readonly code: ChatErrorCode;
  readonly detail?: string;
  constructor(code: ChatErrorCode, detail?: string) {
    super(detail ?? code);
    this.name = "ChatError";
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

export interface ChatOptions<Output, Context extends ToolContext> {
  assistant: Assistant<Output, Context, any>;
  store: ChatStore;
  provider: AiProvider;
  ledger: CostLedger;
  pricing?: Pricing;
  /** Text shown for a completed assistant answer. */
  text: (value: Output) => string;
  /** New conversation and turn ids; default `crypto.randomUUID`. */
  id?: () => string;
  /** Clock as an ISO string; default `new Date().toISOString()`. */
  now?: () => string;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

export interface ChatSendInput<Context extends ToolContext> {
  ownerId: string;
  text: string;
  /** Inbound message idempotency key: the same reference in the same owner never answers twice. */
  reference?: string;
  conversationId?: string;
  channel?: string;
  channelRef?: string | null;
  subject?: string | null;
  context: Context;
  signal?: AbortSignal;
  onEvent?: (event: ChatEvent) => void;
}

export interface ChatDecideInput<Context extends ToolContext> {
  ownerId: string;
  conversationId: string;
  /** `conversation.version` the person saw when the approvals were shown. */
  version: number;
  decisions: readonly ToolApprovalDecision[];
  context: Context;
  signal?: AbortSignal;
  onEvent?: (event: ChatEvent) => void;
}

export type ChatResult =
  | { status: "completed"; conversation: ChatConversationView; turn: ChatTurn }
  | {
      status: "approval_required";
      conversation: ChatConversationView;
      turn: ChatTurn;
      approvals: readonly PendingToolApproval[];
    }
  | { status: "failed"; conversation: ChatConversationView; turn: ChatTurn };

export interface Chat<Context extends ToolContext = ToolContext> {
  readonly assistantKey: string;
  send(input: ChatSendInput<Context>): Promise<ChatResult>;
  decide(input: ChatDecideInput<Context>): Promise<ChatResult>;
  get(ownerId: string, conversationId: string): Promise<ChatConversationSnapshot | null>;
  list(ownerId: string, options?: { limit?: number }): Promise<ChatConversationSummary[]>;
  remove(ownerId: string, conversationId: string): Promise<boolean>;
}

const requireText = (value: unknown, what: string): string => {
  if (typeof value !== "string" || value.trim() === "")
    throw new ChatError("invalid_input", `${what} must not be empty`);
  return value;
};

/** Declares a conversation base around one assistant and its durable store. */
export function createChat<Output, Context extends ToolContext = ToolContext>(
  options: ChatOptions<Output, Context>,
): Chat<Context> {
  if (options.assistant.key.trim() === "")
    throw new TypeError("createChat: assistant.key must not be empty");
  if (typeof options.text !== "function")
    throw new TypeError("createChat: text must map the assistant output to the shown text");
  const newId = options.id ?? (() => crypto.randomUUID());
  const now = options.now ?? (() => new Date().toISOString());
  const locks = new Map<string, Promise<unknown>>();

  const withLock = async <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const previous = locks.get(key) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    locks.set(key, tail);
    try {
      return await run;
    } finally {
      if (locks.get(key) === tail) locks.delete(key);
    }
  };

  const saveConversation = async (conversation: ChatConversation): Promise<void> => {
    const expected = conversation.version;
    conversation.version = expected + 1;
    const saved = await options.store.save(conversation, expected);
    if (!saved)
      throw new ChatError(
        "conflict",
        "the conversation changed while the turn was being written; reload it",
      );
  };

  const emitTo =
    (listener?: (event: ChatEvent) => void) =>
    (event: ChatEvent): void => {
      if (!listener) return;
      try {
        listener(event);
      } catch {
        // An observer never breaks the turn.
      }
    };

  const historyOf = (conversation: ChatConversation): HistoryTurn[] => {
    const history: HistoryTurn[] = [];
    for (const turn of conversation.turns) {
      if (turn.status !== "complete" || turn.assistantText === null) continue;
      history.push({ role: "user", text: turn.userText });
      history.push({ role: "assistant", text: turn.assistantText });
    }
    return history;
  };

  const answerDeps = (
    conversationId: string,
    turnId: string,
    input: { signal?: AbortSignal },
    emit: (event: ChatEvent) => void,
    runs: ChatToolRun[],
  ): AnswerDeps => ({
    provider: options.provider,
    ledger: options.ledger,
    ...(options.pricing ? { pricing: options.pricing } : {}),
    ...(options.log ? { log: options.log } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    onText: (text) => emit({ type: "text", conversationId, turnId, text }),
    onToolRun: (run: LoopToolRun) => {
      const entry: ChatToolRun = {
        callId: run.callId,
        name: run.name,
        outcome: run.outcome,
      };
      runs.push(entry);
      emit({ type: "tool", conversationId, turnId, run: entry });
    },
  });

  async function finishTurn(
    conversation: ChatConversation,
    turn: ChatTurn,
    result: AnswerResult<Output>,
    runs: ChatToolRun[],
    emit: (event: ChatEvent) => void,
  ): Promise<ChatResult> {
    const at = now();
    turn.toolRuns = runs;
    turn.updatedAt = at;
    conversation.updatedAt = at;
    if (result.ok) {
      turn.assistantText = options.text(result.value);
      turn.status = "complete";
      turn.errorCode = null;
      conversation.pending = null;
      await saveConversation(conversation);
      const view = conversationView(conversation);
      const snapshot = structuredClone(turn);
      emit({ type: "turn_completed", conversation: view, turn: snapshot });
      return { status: "completed", conversation: view, turn: snapshot };
    }
    if (result.code === "approval_required") {
      turn.assistantText = null;
      turn.status = "approval_required";
      turn.errorCode = null;
      conversation.pending = {
        turnId: turn.id,
        approvals: result.approvals,
        resume: result.resume,
      };
      await saveConversation(conversation);
      const view = conversationView(conversation);
      const snapshot = structuredClone(turn);
      const approvals = result.approvals;
      emit({ type: "approval_required", conversation: view, turn: snapshot, approvals });
      return { status: "approval_required", conversation: view, turn: snapshot, approvals };
    }
    turn.assistantText = null;
    turn.status = "failed";
    turn.errorCode = result.code;
    conversation.pending = null;
    await saveConversation(conversation);
    const view = conversationView(conversation);
    const snapshot = structuredClone(turn);
    emit({ type: "turn_failed", conversation: view, turn: snapshot });
    return { status: "failed", conversation: view, turn: snapshot };
  }

  function duplicateResult(
    conversation: ChatConversation,
    turn: ChatTurn,
    emit: (event: ChatEvent) => void,
  ): ChatResult {
    const view = conversationView(conversation);
    const snapshot = structuredClone(turn);
    if (turn.status === "complete") {
      emit({ type: "turn_completed", conversation: view, turn: snapshot });
      return { status: "completed", conversation: view, turn: snapshot };
    }
    if (turn.status === "approval_required") {
      const approvals =
        conversation.pending?.turnId === turn.id ? conversation.pending.approvals : [];
      emit({ type: "approval_required", conversation: view, turn: snapshot, approvals });
      return { status: "approval_required", conversation: view, turn: snapshot, approvals };
    }
    if (turn.status === "failed") {
      emit({ type: "turn_failed", conversation: view, turn: snapshot });
      return { status: "failed", conversation: view, turn: snapshot };
    }
    throw new ChatError("conflict", "the turn is still being answered");
  }

  async function send(input: ChatSendInput<Context>): Promise<ChatResult> {
    const ownerId = requireText(input.ownerId, "ownerId");
    const text = requireText(input.text, "text");
    const reference =
      input.reference === undefined ? newId() : requireText(input.reference, "reference");
    if (input.conversationId !== undefined) requireText(input.conversationId, "conversationId");
    const channel = input.channel === undefined ? "web" : requireText(input.channel, "channel");
    if (
      input.channelRef !== undefined &&
      input.channelRef !== null &&
      (typeof input.channelRef !== "string" || input.channelRef.trim() === "")
    )
      throw new ChatError("invalid_input", "channelRef must be null or a non-empty text");
    const channelRef = input.channelRef ?? null;
    const emit = emitTo(input.onEvent);

    const existing = await options.store.findByReference(ownerId, reference);
    if (existing) {
      if (input.conversationId !== undefined && input.conversationId !== existing.conversationId)
        throw new ChatError("conflict", "this reference already belongs to another conversation");
      const conversation = await options.store.get(ownerId, existing.conversationId);
      if (!conversation) throw new ChatError("not_found", "the conversation was not found");
      return duplicateResult(conversation, existing.turn, emit);
    }

    let conversation: ChatConversation | null = null;
    if (input.conversationId !== undefined) {
      conversation = await options.store.get(ownerId, input.conversationId);
      if (!conversation) throw new ChatError("not_found", "the conversation was not found");
    } else if (channelRef !== null) {
      const found = await options.store.findByChannel(ownerId, channel, channelRef);
      if (found) {
        conversation = await options.store.get(ownerId, found);
        if (!conversation) throw new ChatError("not_found", "the conversation was not found");
      }
    }
    if (!conversation) {
      const at = now();
      const created: ChatConversation = {
        id: newId(),
        ownerId,
        channel,
        channelRef,
        assistantKey: options.assistant.key,
        createdAt: at,
        updatedAt: at,
        version: 1,
        turns: [],
        pending: null,
      };
      try {
        await options.store.create(created);
        conversation = created;
      } catch (error) {
        if (channelRef !== null) {
          const found = await options.store.findByChannel(ownerId, channel, channelRef);
          const loaded = found ? await options.store.get(ownerId, found) : null;
          if (loaded) conversation = loaded;
        }
        if (!conversation) throw error;
      }
    }
    const conversationId = conversation.id;

    return withLock(`${ownerId}:${conversationId}`, async () => {
      const current = await options.store.get(ownerId, conversationId);
      if (!current) throw new ChatError("not_found", "the conversation was not found");
      const raced = await options.store.findByReference(ownerId, reference);
      if (raced) {
        if (raced.conversationId !== conversationId)
          throw new ChatError("conflict", "this reference already belongs to another conversation");
        return duplicateResult(current, raced.turn, emit);
      }
      if (current.pending)
        throw new ChatError(
          "approval_pending",
          "decide the pending approvals before sending another message",
        );
      const at = now();
      const seq = current.turns.reduce((max, turn) => Math.max(max, turn.seq), 0) + 1;
      const turn: ChatTurn = {
        id: newId(),
        seq,
        reference,
        userText: text,
        assistantText: null,
        toolRuns: [],
        status: "working",
        errorCode: null,
        createdAt: at,
        updatedAt: at,
      };
      current.turns.push(turn);
      current.updatedAt = at;
      await saveConversation(current);
      emit({
        type: "turn_started",
        conversation: conversationView(current),
        turn: structuredClone(turn),
      });

      const runs: ChatToolRun[] = [];
      let result: AnswerResult<Output>;
      try {
        result = await answer(
          options.assistant,
          answerDeps(conversationId, turn.id, input, emit, runs),
          {
            reference: `chat:${conversationId}:${turn.id}`,
            question: text,
            history: historyOf(current),
            context: input.context,
            scope: `chat:${conversationId}`,
            subject: input.subject ?? ownerId,
          },
        );
      } catch {
        options.log?.("chat_turn_failed", {
          conversationId,
          turnId: turn.id,
          reason: "unexpected",
        });
        turn.assistantText = null;
        turn.status = "failed";
        turn.errorCode = "unavailable";
        turn.toolRuns = runs;
        turn.updatedAt = now();
        current.pending = null;
        current.updatedAt = now();
        await saveConversation(current);
        const view = conversationView(current);
        const snapshot = structuredClone(turn);
        emit({ type: "turn_failed", conversation: view, turn: snapshot });
        return { status: "failed", conversation: view, turn: snapshot };
      }
      return finishTurn(current, turn, result, runs, emit);
    });
  }

  async function decide(input: ChatDecideInput<Context>): Promise<ChatResult> {
    const ownerId = requireText(input.ownerId, "ownerId");
    const conversationId = requireText(input.conversationId, "conversationId");
    if (!Number.isInteger(input.version) || input.version < 1)
      throw new ChatError("invalid_input", "version must be a whole number, 1 or more");
    if (!Array.isArray(input.decisions))
      throw new ChatError("invalid_input", "decisions must be a list");
    const emit = emitTo(input.onEvent);

    return withLock(`${ownerId}:${conversationId}`, async () => {
      const conversation = await options.store.get(ownerId, conversationId);
      if (!conversation) throw new ChatError("not_found", "the conversation was not found");
      const pending = conversation.pending;
      if (!pending)
        throw new ChatError("no_pending_approval", "this conversation has no approvals waiting");
      if (input.version !== conversation.version)
        throw new ChatError(
          "conflict",
          "the conversation changed since the approvals were shown; reload it",
        );
      const turn = conversation.turns.find((entry) => entry.id === pending.turnId);
      if (!turn)
        throw new ChatError("no_pending_approval", "the turn waiting for approval was not found");
      try {
        checkApprovalDecisions(pending.resume.loop.pending, input.decisions);
      } catch (error) {
        if (error instanceof ToolApprovalError)
          throw new ChatError("invalid_decision", error.message);
        throw error;
      }
      conversation.pending = null;
      turn.status = "working";
      turn.updatedAt = now();
      emit({
        type: "turn_started",
        conversation: conversationView(conversation),
        turn: structuredClone(turn),
      });
      const runs: ChatToolRun[] = [...turn.toolRuns];
      let result: AnswerResult<Output>;
      try {
        result = await resumeAnswer(
          options.assistant,
          answerDeps(conversationId, turn.id, input, emit, runs),
          { resume: pending.resume, decisions: input.decisions, context: input.context },
        );
      } catch {
        options.log?.("chat_turn_failed", {
          conversationId,
          turnId: turn.id,
          reason: "unexpected",
        });
        turn.assistantText = null;
        turn.status = "failed";
        turn.errorCode = "unavailable";
        turn.toolRuns = runs;
        turn.updatedAt = now();
        conversation.pending = null;
        conversation.updatedAt = now();
        await saveConversation(conversation);
        const view = conversationView(conversation);
        const snapshot = structuredClone(turn);
        emit({ type: "turn_failed", conversation: view, turn: snapshot });
        return { status: "failed", conversation: view, turn: snapshot };
      }
      if (!result.ok && result.code === "invalid_approval") {
        // Pending stays in the store; only the in-memory copy was touched.
        throw new ChatError("invalid_decision", result.detail);
      }
      return finishTurn(conversation, turn, result, runs, emit);
    });
  }

  return {
    assistantKey: options.assistant.key,
    send,
    decide,
    async get(ownerId, conversationId) {
      const conversation = await options.store.get(ownerId, conversationId);
      if (!conversation) return null;
      return {
        conversation: conversationView(conversation),
        turns: structuredClone(conversation.turns),
      };
    },
    async list(ownerId, listOptions = {}) {
      return options.store.list(ownerId, listOptions);
    },
    async remove(ownerId, conversationId) {
      return options.store.remove(ownerId, conversationId);
    },
  };
}
