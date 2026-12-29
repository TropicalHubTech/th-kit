import type { ChatClient, ChatClientResult, ChatClientSendInput } from "./client.ts";
import type {
  ChatConversationView,
  ChatEvent,
  ChatTurn,
  ToolApprovalDecision,
} from "./protocol.ts";

// The headless conversation state: consumes the client's events, keeps turns by id (stable for React keys), tracks the
// pending approvals and owns cancellation. No framework, no DOM.

export interface ChatControllerState {
  conversation: ChatConversationView | null;
  turns: readonly ChatTurn[];
  isStreaming: boolean;
  error: { code: string; detail?: string } | null;
}

export interface ChatController {
  getState(): ChatControllerState;
  subscribe(listener: () => void): () => void;
  open(conversationId: string, options?: { signal?: AbortSignal }): Promise<void>;
  reset(): void;
  send(
    text: string,
    options?: { conversationId?: string; reference?: string; signal?: AbortSignal },
  ): Promise<ChatClientResult>;
  decide(
    decisions: readonly ToolApprovalDecision[],
    options?: { signal?: AbortSignal },
  ): Promise<ChatClientResult>;
  cancel(): void;
}

const emptyState = (): ChatControllerState => ({
  conversation: null,
  turns: [],
  isStreaming: false,
  error: null,
});

const upsertTurn = (turns: readonly ChatTurn[], turn: ChatTurn): readonly ChatTurn[] => {
  const index = turns.findIndex((entry) => entry.id === turn.id);
  if (index === -1) return [...turns, turn].toSorted((a, b) => a.seq - b.seq);
  const next = [...turns];
  next[index] = turn;
  return next;
};

export function applyChatEvent(state: ChatControllerState, event: ChatEvent): ChatControllerState {
  switch (event.type) {
    case "turn_started":
      return {
        ...state,
        conversation: event.conversation,
        turns: upsertTurn(state.turns, event.turn),
        isStreaming: true,
        error: null,
      };
    case "text":
      return {
        ...state,
        turns: state.turns.map((turn) =>
          turn.id === event.turnId ? { ...turn, assistantText: event.text } : turn,
        ),
        isStreaming: true,
      };
    case "tool":
      return {
        ...state,
        turns: state.turns.map((turn) => {
          if (turn.id !== event.turnId) return turn;
          const runs = turn.toolRuns.filter((run) => run.callId !== event.run.callId);
          return { ...turn, toolRuns: [...runs, event.run] };
        }),
        isStreaming: true,
      };
    case "approval_required":
      return {
        ...state,
        conversation: event.conversation,
        turns: upsertTurn(state.turns, event.turn),
        isStreaming: false,
        error: null,
      };
    case "turn_completed":
      return {
        ...state,
        conversation: event.conversation,
        turns: upsertTurn(state.turns, event.turn),
        isStreaming: false,
        error: null,
      };
    case "turn_failed":
      return {
        ...state,
        conversation: event.conversation,
        turns: upsertTurn(state.turns, event.turn),
        isStreaming: false,
        error: event.turn.errorCode ? { code: event.turn.errorCode } : null,
      };
    case "error":
      return {
        ...state,
        isStreaming: false,
        error: {
          code: event.code,
          ...(event.detail === undefined ? {} : { detail: event.detail }),
        },
      };
  }
}

const applyResult = (state: ChatControllerState, result: ChatClientResult): ChatControllerState => {
  if (result.status === "error") {
    return {
      ...state,
      isStreaming: false,
      error: result.error ?? { code: "unavailable" },
    };
  }
  if (result.conversation) {
    const turns = result.turn ? upsertTurn(state.turns, result.turn) : state.turns;
    return { ...state, conversation: result.conversation, turns, isStreaming: false };
  }
  return { ...state, isStreaming: false };
};

export function createChatController(client: ChatClient): ChatController {
  let state = emptyState();
  const listeners = new Set<() => void>();
  let active: AbortController | null = null;

  const setState = (next: ChatControllerState): void => {
    state = next;
    for (const listener of listeners) listener();
  };

  const collect = (event: ChatEvent): void => {
    setState(applyChatEvent(state, event));
  };

  const run = async (
    call: (signal: AbortSignal) => Promise<ChatClientResult>,
    external?: AbortSignal,
  ): Promise<ChatClientResult> => {
    const controller = new AbortController();
    active = controller;
    const onAbort = () => controller.abort(external?.reason);
    if (external) {
      if (external.aborted) controller.abort(external.reason);
      else external.addEventListener("abort", onAbort, { once: true });
    }
    setState({ ...state, isStreaming: true, error: null });
    try {
      const result = await call(controller.signal);
      setState(applyResult(state, result));
      return result;
    } catch (error) {
      const aborted = controller.signal.aborted;
      const detail = error instanceof Error ? error.message : undefined;
      const result: ChatClientResult = {
        status: "error",
        error: {
          code: aborted ? "aborted" : "unavailable",
          ...(aborted || detail === undefined ? {} : { detail }),
        },
      };
      setState(
        aborted
          ? { ...state, isStreaming: false }
          : {
              ...state,
              isStreaming: false,
              error: { code: "unavailable", ...(detail ? { detail } : {}) },
            },
      );
      return result;
    } finally {
      external?.removeEventListener("abort", onAbort);
      if (active === controller) active = null;
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async open(conversationId, options = {}) {
      try {
        const snapshot = await client.get(conversationId, options);
        if (!snapshot) {
          setState({ ...state, error: { code: "not_found" } });
          return;
        }
        setState({
          conversation: snapshot.conversation,
          turns: [...snapshot.turns],
          isStreaming: false,
          error: null,
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : undefined;
        setState({
          ...state,
          error: {
            code: "unavailable",
            ...(detail === undefined ? {} : { detail }),
          },
        });
      }
    },
    reset() {
      if (active) active.abort(new DOMException("reset", "AbortError"));
      setState(emptyState());
    },
    async send(text, options = {}) {
      const conversationId = options.conversationId ?? state.conversation?.id;
      const input: ChatClientSendInput = {
        text,
        ...(conversationId === undefined ? {} : { conversationId }),
        ...(options.reference === undefined ? {} : { reference: options.reference }),
      };
      return run((signal) => client.send(input, { signal, onEvent: collect }), options.signal);
    },
    async decide(decisions, options = {}) {
      const conversation = state.conversation;
      if (!conversation) {
        const result: ChatClientResult = {
          status: "error",
          error: { code: "no_pending_approval" },
        };
        setState({ ...state, error: { code: "no_pending_approval" } });
        return result;
      }
      return run(
        (signal) =>
          client.decide(
            {
              conversationId: conversation.id,
              version: conversation.version,
              decisions,
            },
            { signal, onEvent: collect },
          ),
        options.signal,
      );
    },
    cancel() {
      if (active) active.abort(new DOMException("cancelled", "AbortError"));
      const turns = state.turns.map((turn) =>
        turn.status === "working"
          ? { ...turn, status: "failed" as const, errorCode: "aborted" }
          : turn,
      );
      setState({ ...state, turns, isStreaming: false });
    },
  };
}
