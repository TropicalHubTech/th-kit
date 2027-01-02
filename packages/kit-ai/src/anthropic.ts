import { withRetryAfter } from "./limit.ts";
import { isEventStream, readServerSentEvents } from "./sse.ts";
import {
  AiProviderError,
  type AiProvider,
  type CallOptions,
  type ChatMessage,
  type CompletionRequest,
  type CompletionResult,
  type ToolCall,
} from "./types.ts";

// The Claude Messages API (`POST /v1/messages`) as a provider, with structured output and streaming. No SDK: it is one POST.
// `readAnthropicMessage` is also for a project that builds its own request (images, its own metering) and only wants the answer
// read, streamed or not, into the shape of the non-streaming body.

export interface AnthropicBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
  [key: string]: unknown;
}

/** Token counts as the API names them; the cached part of a prompt is counted apart from `input_tokens`. */
export interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  [key: string]: unknown;
}

/** The body of a non-streaming answer, which a streamed one is assembled into. */
export interface AnthropicMessage {
  content?: AnthropicBlock[];
  model?: string;
  stop_reason?: string | null;
  usage?: AnthropicUsage | undefined;
}

/** An `error` event inside a stream that had started: the model had begun, so the call may have been charged. */
export class AnthropicStreamError extends AiProviderError {
  constructor(readonly errorType: string | undefined) {
    super("invalid_response", `the stream ended with ${errorType ?? "an error"}`);
    this.name = "AnthropicStreamError";
  }
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

const textOf = (content: readonly AnthropicBlock[]): string =>
  content.map((block) => (block.type === "text" ? (block.text ?? "") : "")).join("");

/** Usage counts are cumulative: each report replaces the fields it names. */
const withUsage = (
  known: AnthropicUsage | undefined,
  next: unknown,
): AnthropicUsage | undefined => {
  const named = Object.entries(record(next)).filter(([, value]) => value !== null);
  return named.length === 0 ? known : { ...known, ...Object.fromEntries(named) };
};

async function readStream(
  response: Response,
  onText: ((text: string) => void) | undefined,
): Promise<AnthropicMessage> {
  const message: AnthropicMessage = { content: [] };
  const blocks: AnthropicBlock[] = [];
  /** The JSON of each tool input, which arrives in pieces. */
  const inputs: string[] = [];
  let text = "";
  /** Text that belongs to no text block. */
  let stray = "";
  // Whoever listens never breaks the call that is read: what is written reaches the result all the same.
  const tell = (shown: string) => {
    try {
      onText?.(shown);
    } catch {
      // Nothing to do.
    }
  };
  for await (const { data } of readServerSentEvents(response.body)) {
    let event: Record<string, unknown>;
    try {
      event = record(JSON.parse(data));
    } catch (error) {
      throw new AiProviderError("invalid_response", "stream event", { cause: error });
    }
    const index = typeof event.index === "number" ? event.index : 0;
    if (event.type === "message_start") {
      const started = record(event.message);
      if (typeof started.model === "string") message.model = started.model;
      message.usage = withUsage(undefined, started.usage);
    } else if (event.type === "content_block_start") {
      blocks[index] = { ...(record(event.content_block) as AnthropicBlock) };
    } else if (event.type === "content_block_delta") {
      const delta = record(event.delta);
      const block = blocks[index];
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        // Text that arrives with no text block announced (a proxy or a test double left it out) is still the answer.
        if (block?.type === "text") block.text = (block.text ?? "") + delta.text;
        else stray += delta.text;
        text += delta.text;
        if (delta.text !== "") tell(text);
      } else if (!block) continue;
      else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string")
        inputs[index] = (inputs[index] ?? "") + delta.partial_json;
      else if (delta.type === "thinking_delta" && typeof delta.thinking === "string")
        block.thinking = `${(block.thinking as string | undefined) ?? ""}${delta.thinking}`;
      else if (delta.type === "signature_delta") block.signature = delta.signature;
    } else if (event.type === "content_block_stop") {
      const block = blocks[index];
      if (block?.type !== "tool_use" || !inputs[index]) continue;
      try {
        block.input = JSON.parse(inputs[index]);
      } catch {
        // A cut input stays empty: the tool's schema refuses it and the model is told.
        block.input = {};
      }
    } else if (event.type === "message_delta") {
      const delta = record(event.delta);
      if (typeof delta.stop_reason === "string") message.stop_reason = delta.stop_reason;
      message.usage = withUsage(message.usage, event.usage);
    } else if (event.type === "message_stop") {
      message.content = [
        ...blocks.filter(Boolean),
        ...(stray ? [{ type: "text", text: stray }] : []),
      ];
      return message;
    } else if (event.type === "error") {
      const type = record(event.error).type;
      throw new AnthropicStreamError(typeof type === "string" ? type : undefined);
    }
    // `ping` and event types added later are ignored.
  }
  throw new AiProviderError("invalid_response", "the stream ended early");
}

/**
 * The answer of a successful response: a streamed one is assembled into the same shape a plain one has, calling `onText` with
 * all the text so far as it arrives. Throws `AiProviderError` with a code that keeps the reserved cost when the model may have
 * run (`invalid_response`, `timeout`).
 */
export async function readAnthropicMessage(
  response: Response,
  options: { onText?: ((text: string) => void) | undefined } = {},
): Promise<AnthropicMessage> {
  if (isEventStream(response)) return readStream(response, options.onText);
  try {
    return (await response.json()) as AnthropicMessage;
  } catch (error) {
    throw new AiProviderError("invalid_response", "Messages API body", { cause: error });
  }
}

/** Keywords structured output rejects with a 400; the base checks them itself after the answer arrives. */
const UNSUPPORTED = new Set([
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "maxItems",
  "uniqueItems",
]);
const SCHEMA_MAPS = new Set(["properties", "$defs", "definitions"]);
const SCHEMA_LISTS = new Set(["anyOf", "allOf"]);

/** A JSON Schema as structured output takes it: no size constraints, and objects closed. */
function structuredSchema(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return schema;
  const source = schema as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (UNSUPPORTED.has(key) || (key === "minItems" && Number(value) > 1)) continue;
    if (SCHEMA_MAPS.has(key))
      result[key] = Object.fromEntries(
        Object.entries(record(value)).map(([name, child]) => [name, structuredSchema(child)]),
      );
    else if (SCHEMA_LISTS.has(key) && Array.isArray(value))
      result[key] = value.map(structuredSchema);
    else if (key === "items") result[key] = structuredSchema(value);
    else result[key] = value;
  }
  if (result.type === "object" && result.properties) result.additionalProperties = false;
  return result;
}

/** The turns as the API takes them: the results of one round of tools travel together in one user message. */
function toWireMessages(messages: readonly ChatMessage[]): unknown[] {
  const wire: unknown[] = [];
  let results: unknown[] | null = null;
  for (const message of messages) {
    if (message.role === "tool") {
      if (!results) {
        results = [];
        wire.push({ role: "user", content: results });
      }
      results.push({
        type: "tool_result",
        tool_use_id: message.toolCallId,
        content: message.content,
      });
      continue;
    }
    results = null;
    if (message.role === "assistant" && message.toolCalls?.length) {
      const asked = new Set(message.toolCalls.map((call) => call.id));
      // Its own blocks go back as they came; an ask the loop did not honour is left out, as it has no result.
      const replayed = Array.isArray(message.replay)
        ? (message.replay as AnthropicBlock[]).filter(
            (block) => block.type !== "tool_use" || asked.has(block.id ?? ""),
          )
        : null;
      wire.push({
        role: "assistant",
        content: replayed ?? [
          ...(message.content ? [{ type: "text", text: message.content }] : []),
          ...message.toolCalls.map(({ id, name, input }) => ({
            type: "tool_use",
            id,
            name,
            input,
          })),
        ],
      });
    } else wire.push({ role: message.role, content: message.content });
  }
  return wire;
}

const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

/** The 5-minute cache, the cheapest to write: each step of a loop renews it. */
const EPHEMERAL = { type: "ephemeral" } as const;

/** The whole prompt, cached parts included. */
function promptTokens(usage: AnthropicUsage | undefined): number | null {
  const input = count(usage?.input_tokens);
  return input === null
    ? null
    : input +
        (count(usage?.cache_creation_input_tokens) ?? 0) +
        (count(usage?.cache_read_input_tokens) ?? 0);
}

/** The answer was declined, or never matched the schema: what came may be cut anywhere, a tool's input included. */
const isUnusable = (message: AnthropicMessage): boolean =>
  message.stop_reason === "refusal" || message.stop_reason === "schema_enforcement_failed";

function resultOf(message: AnthropicMessage, model: string): CompletionResult {
  // An unusable answer gives no text and no tool to run. The call was paid, so its tokens still count.
  const content = Array.isArray(message.content) && !isUnusable(message) ? message.content : [];
  const toolCalls: ToolCall[] = content.flatMap((block) =>
    block.type === "tool_use" && block.id && block.name
      ? [{ id: block.id, name: block.name, input: block.input ?? {} }]
      : [],
  );
  const cacheReadTokens = count(message.usage?.cache_read_input_tokens);
  const cacheWriteTokens = count(message.usage?.cache_creation_input_tokens);
  return {
    content: textOf(content),
    model: message.model ?? model,
    inputTokens: promptTokens(message.usage),
    outputTokens: count(message.usage?.output_tokens),
    ...(cacheReadTokens ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens ? { cacheWriteTokens } : {}),
    ...(toolCalls.length > 0 ? { toolCalls, replay: content } : {}),
  };
}

export interface AnthropicOptions {
  apiKey: string;
  /** Used when the admin chose no model. There is no built-in default: the choice is yours. */
  defaultModel: string;
  /** Full URL of the Messages endpoint. */
  url?: string;
  /** The whole call, the streaming of it included. Default 15 s. */
  timeoutMs?: number;
  /** How much the model may reason before answering; the model's own default when absent. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  fetch?: typeof fetch;
}

/**
 * The Claude Messages API with structured output. Sampling parameters are not sent (current models reject them). Current models
 * reason before answering and that counts against `maxOutputTokens`: leave room for it. A request with tools, or with their
 * results, asks for prompt caching; the result says how much of `inputTokens` the cache served and took.
 */
export function createAnthropicProvider(options: AnthropicOptions): AiProvider {
  const send = options.fetch ?? fetch;
  const url = options.url ?? "https://api.anthropic.com/v1/messages";
  const timeoutMs = options.timeoutMs ?? 15_000;
  return {
    defaultModel: options.defaultModel,
    async complete(request: CompletionRequest, call: CallOptions = {}) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
      // A tool loop sends its growing prompt again on every step. A single call would pay to write a cache nobody reads.
      const isLoop =
        Boolean(request.tools?.length) || request.messages.some(({ role }) => role === "tool");
      const body = {
        model: request.model,
        max_tokens: request.maxOutputTokens,
        // Tools render before the system prompt, so this one marker holds both.
        system:
          isLoop && request.system
            ? [{ type: "text", text: request.system, cache_control: EPHEMERAL }]
            : request.system,
        // The API puts this one on the last block, and so it moves along as the conversation grows.
        ...(isLoop ? { cache_control: EPHEMERAL } : {}),
        messages: toWireMessages(request.messages),
        output_config: {
          format: { type: "json_schema", schema: structuredSchema(request.schema) },
          ...(options.effort ? { effort: options.effort } : {}),
        },
        ...(request.tools?.length
          ? {
              tools: request.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                input_schema: tool.inputSchema,
              })),
            }
          : {}),
        ...(call.onText ? { stream: true } : {}),
      };
      let response: Response;
      try {
        response = await send(url, {
          method: "POST",
          headers: {
            "x-api-key": options.apiKey,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
          signal,
        });
      } catch (error) {
        const aborted =
          error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new AiProviderError(
          aborted ? "timeout" : "unavailable",
          aborted ? "Messages API timeout" : "Messages API unreachable",
          { cause: error },
        );
      }
      // Only the status goes into the error: a body can echo the prompt, which holds what the user typed.
      if (response.status === 400 || response.status === 404)
        throw new AiProviderError("model_unknown", `Messages API ${response.status}`);
      if (response.status === 401 || response.status === 403)
        throw new AiProviderError("refused", `Messages API ${response.status}`);
      if (!response.ok)
        throw withRetryAfter(
          new AiProviderError("unavailable", `Messages API ${response.status}`),
          response,
        );
      const message = await readAnthropicMessage(response, { onText: call.onText });
      if (isUnusable(message)) call.onText?.("");
      return resultOf(message, request.model);
    },
  };
}
