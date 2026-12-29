import type { ChatEvent, ChatTurn } from "./protocol.ts";

// Maps the chat event stream to the AG-UI protocol event names (RUN_STARTED, TEXT_MESSAGE_*, TOOL_CALL_*, RUN_FINISHED,
// RUN_ERROR, CUSTOM). The mapper is stateful per request: a text snapshot becomes a delta and one message is opened once.

export interface AgUiEvent {
  type: string;
  timestamp?: number;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface AgUiMapper {
  push(event: ChatEvent): AgUiEvent[];
}

export function createAgUiMapper(options: { threadId?: string; runId?: string } = {}): AgUiMapper {
  let threadId = options.threadId;
  let runId = options.runId;
  let started = false;
  let messageStarted = false;
  let messageId = "assistant";
  let previousText = "";
  let ended = false;

  const baseStart = (): AgUiEvent[] => {
    if (started) return [];
    started = true;
    return [{ type: "RUN_STARTED", threadId: threadId ?? "unknown", runId: runId ?? "unknown" }];
  };
  const startMessage = (): AgUiEvent[] => {
    if (messageStarted) return [];
    messageStarted = true;
    return [{ type: "TEXT_MESSAGE_START", messageId, role: "assistant" }];
  };
  const endMessage = (): AgUiEvent[] => {
    if (!messageStarted || ended) return [];
    ended = true;
    return [{ type: "TEXT_MESSAGE_END", messageId }];
  };
  const startRun = (turn: ChatTurn): AgUiEvent[] => {
    runId = turn.id;
    messageId = `${turn.id}:assistant`;
    started = false;
    messageStarted = false;
    ended = false;
    previousText = "";
    return baseStart();
  };
  const contentOf = (text: string): AgUiEvent[] => {
    if (text === "") {
      previousText = "";
      return [];
    }
    let delta = "";
    if (text.startsWith(previousText)) delta = text.slice(previousText.length);
    else if (previousText === "") delta = text;
    if (previousText !== "" && !text.startsWith(previousText)) {
      // A superseded attempt replaces the snapshot; AG-UI deltas cannot retract, so only a new message can show it.
      return [];
    }
    previousText = text;
    if (delta === "") return [];
    return [...startMessage(), { type: "TEXT_MESSAGE_CONTENT", messageId, delta }];
  };

  return {
    push(event) {
      switch (event.type) {
        case "turn_started":
          threadId = event.conversation.id;
          return startRun(event.turn);
        case "text":
          return [...baseStart(), ...contentOf(event.text)];
        case "tool": {
          const events = [...baseStart(), ...startMessage()];
          events.push(
            { type: "TOOL_CALL_START", toolCallId: event.run.callId, toolCallName: event.run.name },
            { type: "TOOL_CALL_ARGS", toolCallId: event.run.callId, delta: "{}" },
            { type: "TOOL_CALL_END", toolCallId: event.run.callId },
            {
              type: "TOOL_CALL_RESULT",
              messageId: `${event.run.callId}:result`,
              toolCallId: event.run.callId,
              content: event.run.outcome,
              role: "tool",
            },
          );
          return events;
        }
        case "approval_required": {
          const events = [...baseStart()];
          if (!messageStarted && event.turn.assistantText)
            events.push(...contentOf(event.turn.assistantText));
          events.push(...endMessage());
          events.push({
            type: "CUSTOM",
            name: "chat.approval_required",
            value: {
              conversation: event.conversation,
              turn: event.turn,
              approvals: event.approvals,
            },
          });
          events.push({
            type: "RUN_FINISHED",
            threadId: threadId ?? event.conversation.id,
            runId: runId ?? event.turn.id,
            result: {
              status: "approval_required",
              conversation: event.conversation,
              turn: event.turn,
              approvals: event.approvals,
            },
          });
          return events;
        }
        case "turn_completed": {
          const events = [...baseStart()];
          if (!messageStarted && event.turn.assistantText)
            events.push(...contentOf(event.turn.assistantText));
          events.push(...endMessage());
          events.push({
            type: "RUN_FINISHED",
            threadId: threadId ?? event.conversation.id,
            runId: runId ?? event.turn.id,
            result: { status: "completed", conversation: event.conversation, turn: event.turn },
          });
          return events;
        }
        case "turn_failed": {
          const events = [...baseStart(), ...endMessage()];
          events.push({
            type: "RUN_ERROR",
            message: event.turn.errorCode ?? "failed",
            code: event.turn.errorCode ?? "failed",
            threadId: threadId ?? event.conversation.id,
            runId: runId ?? event.turn.id,
          });
          return events;
        }
        case "error": {
          const events = [...baseStart(), ...endMessage()];
          events.push({
            type: "RUN_ERROR",
            message: event.detail ?? event.code,
            code: event.code,
            threadId: threadId ?? "unknown",
            runId: runId ?? "unknown",
          });
          return events;
        }
        default:
          return [];
      }
    },
  };
}
