// Web transport for a chat: POST sends a message or approves a turn and streams SSE; GET returns a conversation snapshot or
// the list. The request signal is passed to the assistant, and a client that disconnects cancels the model call too.
import type { ToolContext } from "@tropicalhub/kit-ai";
import { createAgUiMapper, type AgUiEvent } from "./ag-ui.ts";
import { ChatError, type Chat } from "./chat.ts";
import {
  DEFAULT_CHAT_PATH,
  type ChatErrorBody,
  type ChatErrorCode,
  type ChatEvent,
  type ChatRequest,
} from "./protocol.ts";

export interface ChatIdentity<Context extends ToolContext> {
  ownerId: string;
  context: Context;
}

export interface ChatServerOptions<Context extends ToolContext> {
  chat: Chat<Context>;
  /** Who is asking and their tool context; null answers 401. */
  authenticate: (
    request: Request,
  ) => ChatIdentity<Context> | null | Promise<ChatIdentity<Context> | null>;
  path?: string;
  /** SSE event format. `"chat"` (default) emits `ChatEvent`; `"ag-ui"` emits AG-UI event names. */
  protocol?: "chat" | "ag-ui";
  /** Largest request body. Default 64 KiB. */
  maxBytes?: number;
  /** Other origins allowed to call with credentials; default none (same-origin only). */
  origins?: readonly string[];
  onError?: (error: unknown) => void;
}

export interface ChatServer {
  readonly path: string;
  /** Null when the address is not this chat's endpoint. */
  fetch(request: Request): Promise<Response | null>;
}

const MAX_BODY = 64 * 1024;
const STATUS: Record<ChatErrorCode, number> = {
  unauthenticated: 401,
  not_found: 404,
  invalid_input: 422,
  approval_pending: 409,
  no_pending_approval: 409,
  invalid_decision: 422,
  conflict: 409,
  unavailable: 503,
};

async function readBody(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (declared > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function parseRequest(value: unknown): ChatRequest | string {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return "body must be a JSON object";
  const record = value as Record<string, unknown>;
  if (record.action === "send") {
    if (typeof record.text !== "string" || record.text.trim() === "")
      return "text must be a non-empty string";
    if (
      record.conversationId !== undefined &&
      (typeof record.conversationId !== "string" || record.conversationId.trim() === "")
    )
      return "conversationId must be a non-empty string when present";
    if (record.channel !== undefined && typeof record.channel !== "string")
      return "channel must be a string when present";
    if (
      record.channelRef !== undefined &&
      record.channelRef !== null &&
      typeof record.channelRef !== "string"
    )
      return "channelRef must be a string or null when present";
    if (
      record.reference !== undefined &&
      (typeof record.reference !== "string" || record.reference.trim() === "")
    )
      return "reference must be a non-empty string when present";
    return record as unknown as ChatRequest;
  }
  if (record.action === "decide") {
    if (typeof record.conversationId !== "string" || record.conversationId.trim() === "")
      return "conversationId must be a non-empty string";
    if (!Number.isInteger(record.version) || (record.version as number) < 1)
      return "version must be a whole number, 1 or more";
    if (!Array.isArray(record.decisions)) return "decisions must be a list";
    return record as unknown as ChatRequest;
  }
  return 'action must be "send" or "decide"';
}

export function createChatServer<Context extends ToolContext = ToolContext>(
  options: ChatServerOptions<Context>,
): ChatServer {
  const path = `/${(options.path ?? DEFAULT_CHAT_PATH).replace(/^\/+|\/+$/g, "")}`;
  const maxBytes = options.maxBytes ?? MAX_BODY;
  if (!Number.isInteger(maxBytes) || maxBytes < 1)
    throw new TypeError("createChatServer: maxBytes must be a whole number, 1 or more");
  const origins = new Set(options.origins ?? []);
  for (const origin of origins)
    if (!URL.canParse(origin) || new URL(origin).origin !== origin)
      throw new TypeError(
        `createChatServer: "${origin}" is not an origin. Write scheme, host and port only, e.g. https://app.example.com.`,
      );

  const json = (body: unknown, status = 200): Response =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });
  const refuse = (status: number, code: ChatErrorCode, detail?: string): Response =>
    json({ error: { code, ...(detail ? { detail } : {}) } } satisfies ChatErrorBody, status);
  const withOrigin = (request: Request, response: Response): Response => {
    const origin = request.headers.get("origin");
    if (origins.size > 0) response.headers.append("vary", "Origin");
    if (!origin || !origins.has(origin)) return response;
    response.headers.set("access-control-allow-origin", origin);
    response.headers.set("access-control-allow-credentials", "true");
    return response;
  };

  async function handle(request: Request, identity: ChatIdentity<Context>): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET") {
      const conversationId = url.searchParams.get("conversationId");
      if (conversationId !== null) {
        const snapshot = await options.chat.get(identity.ownerId, conversationId);
        return snapshot ? json(snapshot) : refuse(404, "not_found");
      }
      return json({ conversations: await options.chat.list(identity.ownerId) });
    }
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { allow: "GET, POST, OPTIONS" } });
    if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
      return refuse(415, "invalid_input", "send application/json");
    const text = await readBody(request, maxBytes);
    if (text === null) return refuse(413, "invalid_input", "body is too large");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(400, "invalid_input", "invalid JSON");
    }
    const parsed = parseRequest(body);
    if (typeof parsed === "string") return refuse(422, "invalid_input", parsed);
    const chatRequest = parsed;

    const encoder = new TextEncoder();
    const abort = new AbortController();
    let cancelled = false;
    const mapper =
      options.protocol === "ag-ui"
        ? createAgUiMapper(
            chatRequest.conversationId === undefined
              ? {}
              : { threadId: chatRequest.conversationId },
          )
        : null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          request.signal.removeEventListener("abort", onAbort);
          try {
            controller.close();
          } catch {
            // The consumer already closed it.
          }
        };
        const onAbort = () => {
          abort.abort(request.signal.reason);
          close();
        };
        if (request.signal.aborted) {
          abort.abort(request.signal.reason);
          close();
          return;
        }
        request.signal.addEventListener("abort", onAbort);
        const push = (payload: ChatEvent | AgUiEvent): void => {
          if (closed || cancelled) return;
          try {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
          } catch {
            closed = true;
          }
        };
        const emit = (event: ChatEvent): void => {
          if (mapper) {
            for (const mapped of mapper.push(event)) push(mapped);
          } else push(event);
        };
        void (async () => {
          try {
            if (chatRequest.action === "send")
              await options.chat.send({
                ownerId: identity.ownerId,
                ...(chatRequest.conversationId === undefined
                  ? {}
                  : { conversationId: chatRequest.conversationId }),
                ...(chatRequest.channel === undefined ? {} : { channel: chatRequest.channel }),
                ...(chatRequest.channelRef === undefined
                  ? {}
                  : { channelRef: chatRequest.channelRef }),
                ...(chatRequest.reference === undefined
                  ? {}
                  : { reference: chatRequest.reference }),
                text: chatRequest.text,
                context: identity.context,
                signal: abort.signal,
                onEvent: emit,
              });
            else
              await options.chat.decide({
                ownerId: identity.ownerId,
                conversationId: chatRequest.conversationId,
                version: chatRequest.version,
                decisions: chatRequest.decisions,
                context: identity.context,
                signal: abort.signal,
                onEvent: emit,
              });
          } catch (error) {
            if (error instanceof ChatError)
              emit({
                type: "error",
                code: error.code,
                ...(error.detail === undefined ? {} : { detail: error.detail }),
              });
            else {
              options.onError?.(error);
              emit({ type: "error", code: "unavailable" });
            }
          } finally {
            close();
          }
        })();
      },
      cancel() {
        cancelled = true;
        abort.abort(new DOMException("client disconnected", "AbortError"));
      },
    });
    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-store, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  }

  const fetchHandler = async (
    request: Request,
    identity: ChatIdentity<Context>,
  ): Promise<Response> => {
    try {
      const response = await handle(request, identity);
      return withOrigin(request, response);
    } catch (error) {
      if (error instanceof ChatError)
        return withOrigin(request, refuse(STATUS[error.code], error.code, error.detail));
      options.onError?.(error);
      return withOrigin(request, refuse(503, "unavailable"));
    }
  };

  return {
    path,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== path) return null;
      if (request.method === "OPTIONS") {
        const origin = request.headers.get("origin");
        if (origin && origins.has(origin))
          return new Response(null, {
            status: 204,
            headers: {
              "access-control-allow-origin": origin,
              "access-control-allow-credentials": "true",
              "access-control-allow-methods": "GET, POST, OPTIONS",
              "access-control-allow-headers": "content-type, accept, authorization",
            },
          });
        return new Response(null, { status: 204 });
      }
      let identity: ChatIdentity<Context> | null;
      try {
        identity = await options.authenticate(request);
      } catch (error) {
        options.onError?.(error);
        return withOrigin(request, refuse(503, "unavailable"));
      }
      if (!identity) return withOrigin(request, refuse(401, "unauthenticated"));
      return fetchHandler(request, identity);
    },
  };
}
