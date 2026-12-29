import type {
  ChatConversationSnapshot,
  ChatConversationSummary,
  ChatConversationView,
  ChatEvent,
  ChatTurn,
  PendingToolApproval,
  ToolApprovalDecision,
} from "./protocol.ts";

// Framework-free client for the web chat endpoint: POSTs a send or decide and reads the SSE answer, or reads history with
// GET. It uses the injected fetch and headers hook (cookies or bearer token are the application's). No DOM needed.

export interface ChatClientOptions {
  /** The chat endpoint, e.g. `https://app.example.com/chat`. */
  url: string;
  headers?:
    | Record<string, string>
    | (() => Record<string, string> | Promise<Record<string, string>>);
  fetch?: typeof fetch;
  /** Told about every event, before the caller's own listener. */
  onEvent?: (event: ChatEvent) => void;
}

export interface ChatClientCallOptions {
  signal?: AbortSignal;
  onEvent?: (event: ChatEvent) => void;
}

export interface ChatClientSendInput {
  conversationId?: string;
  text: string;
  reference?: string;
  channel?: string;
  channelRef?: string | null;
}

export interface ChatClientDecideInput {
  conversationId: string;
  version: number;
  decisions: readonly ToolApprovalDecision[];
}

export interface ChatClientResult {
  status: "completed" | "approval_required" | "failed" | "error";
  conversation?: ChatConversationView;
  turn?: ChatTurn;
  approvals?: readonly PendingToolApproval[];
  error?: { code: string; detail?: string };
}

export interface ChatClient {
  send(input: ChatClientSendInput, options?: ChatClientCallOptions): Promise<ChatClientResult>;
  decide(input: ChatClientDecideInput, options?: ChatClientCallOptions): Promise<ChatClientResult>;
  get(
    conversationId: string,
    options?: { signal?: AbortSignal },
  ): Promise<ChatConversationSnapshot | null>;
  list(options?: { signal?: AbortSignal }): Promise<ChatConversationSummary[]>;
}

export class ChatClientError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, message?: string, status?: number) {
    super(message ?? code);
    this.name = "ChatClientError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

const TERMINAL = new Set(["turn_completed", "approval_required", "turn_failed", "error"]);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function headersOf(headers: ChatClientOptions["headers"]): Promise<Record<string, string>> {
  const value = typeof headers === "function" ? await headers() : headers;
  if (value === undefined) return {};
  if (!isRecord(value)) throw new TypeError("chat client: headers must be an object");
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== "string")
      throw new TypeError(`chat client: header "${key}" must be a string`);
    result[key] = entry;
  }
  return result;
}

function resultOf(event: ChatEvent): ChatClientResult | null {
  if (event.type === "turn_completed")
    return { status: "completed", conversation: event.conversation, turn: event.turn };
  if (event.type === "approval_required")
    return {
      status: "approval_required",
      conversation: event.conversation,
      turn: event.turn,
      approvals: event.approvals,
    };
  if (event.type === "turn_failed")
    return {
      status: "failed",
      conversation: event.conversation,
      turn: event.turn,
      error: { code: event.turn.errorCode ?? "failed" },
    };
  if (event.type === "error")
    return {
      status: "error",
      error: { code: event.code, ...(event.detail === undefined ? {} : { detail: event.detail }) },
    };
  return null;
}

async function readEvents(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ChatEvent) => void,
): Promise<ChatClientResult | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  const dispatch = (): ChatClientResult | null => {
    if (data.length === 0) return null;
    const text = data.join("\n");
    data = [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    if (!isRecord(parsed) || typeof parsed.type !== "string") return null;
    const event = parsed as unknown as ChatEvent;
    try {
      onEvent(event);
    } catch {
      // A listener never breaks the stream.
    }
    return TERMINAL.has(event.type) ? resultOf(event) : null;
  };
  const readLine = (line: string): void => {
    if (line === "") return;
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    if (colon === -1) return;
    const field = line.slice(0, colon);
    if (field !== "data") return;
    data.push(line.slice(colon + (line[colon + 1] === " " ? 2 : 1)));
  };
  try {
    for (;;) {
      const chunk = await reader.read();
      buffer += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
      for (let match = /\r?\n/.exec(buffer); match; match = /\r?\n/.exec(buffer)) {
        const line = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        if (line === "") {
          const result = dispatch();
          if (result) return result;
        } else readLine(line);
      }
      if (chunk.done) {
        if (buffer !== "") readLine(buffer);
        const result = dispatch();
        if (result) return result;
        break;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return null;
}

export function createChatClient(options: ChatClientOptions): ChatClient {
  let url: URL;
  try {
    url = new URL(options.url);
  } catch (error) {
    throw new ClientConfigurationError(`chat client: "${options.url}" is not a valid url`, error);
  }
  const fetchImpl = options.fetch ?? fetch;
  const baseUrl = url.href;

  const streamRequest = async (
    body: Record<string, unknown>,
    call: ChatClientCallOptions,
  ): Promise<ChatClientResult> => {
    const headers = {
      ...(await headersOf(options.headers)),
      "content-type": "application/json",
      accept: "text/event-stream",
    };
    const response = await fetchImpl(baseUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      ...(call.signal ? { signal: call.signal } : {}),
    });
    if (!response.ok) {
      let code = response.status === 401 ? "unauthenticated" : "unavailable";
      let detail: string | undefined;
      try {
        const payload = (await response.json()) as { error?: { code?: unknown; detail?: unknown } };
        if (typeof payload?.error?.code === "string") code = payload.error.code;
        if (typeof payload?.error?.detail === "string") detail = payload.error.detail;
      } catch {
        // A non-JSON error body keeps the default code.
      }
      return { status: "error", error: { code, ...(detail === undefined ? {} : { detail }) } };
    }
    if (!response.body)
      return { status: "error", error: { code: "unavailable", detail: "response has no body" } };
    const listener = (event: ChatEvent): void => {
      try {
        options.onEvent?.(event);
      } catch {
        // Ignore a broken configured listener.
      }
      call.onEvent?.(event);
    };
    const terminal = await readEvents(response.body, listener);
    return (
      terminal ?? {
        status: "error",
        error: { code: "unavailable", detail: "the stream ended without a terminal event" },
      }
    );
  };

  const errorOf = (response: Response, fallback: string): ChatClientError => {
    const status = response.status;
    return new ChatClientError(status === 404 ? "not_found" : fallback, fallback, status);
  };

  return {
    async send(input, call = {}) {
      const body: Record<string, unknown> = {
        action: "send",
        text: input.text,
        reference: input.reference ?? crypto.randomUUID(),
        ...(input.conversationId === undefined ? {} : { conversationId: input.conversationId }),
        ...(input.channel === undefined ? {} : { channel: input.channel }),
        ...(input.channelRef === undefined ? {} : { channelRef: input.channelRef }),
      };
      return streamRequest(body, call);
    },
    async decide(input, call = {}) {
      return streamRequest(
        {
          action: "decide",
          conversationId: input.conversationId,
          version: input.version,
          decisions: input.decisions,
        },
        call,
      );
    },
    async get(conversationId, call = {}) {
      const target = new URL(baseUrl);
      target.searchParams.set("conversationId", conversationId);
      const response = await fetchImpl(target.href, {
        method: "GET",
        headers: await headersOf(options.headers),
        ...(call.signal ? { signal: call.signal } : {}),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw errorOf(response, "unavailable");
      return (await response.json()) as ChatConversationSnapshot;
    },
    async list(call = {}) {
      const response = await fetchImpl(baseUrl, {
        method: "GET",
        headers: await headersOf(options.headers),
        ...(call.signal ? { signal: call.signal } : {}),
      });
      if (!response.ok) throw errorOf(response, "unavailable");
      const payload = (await response.json()) as { conversations?: ChatConversationSummary[] };
      return payload.conversations ?? [];
    },
  };
}

class ClientConfigurationError extends TypeError {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "ChatConfigurationError";
  }
}
