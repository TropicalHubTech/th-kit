import { createAnthropicProvider } from "./anthropic.ts";
import { createFakeProvider } from "./fake.ts";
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

/** The whole call, including the wait for the answer. */
export const DEFAULT_TIMEOUT_MS = 15_000;

export interface GatewayOptions {
  apiKey: string;
  /** Full URL of an OpenAI-dialect `/chat/completions` endpoint. */
  url: string;
  /** Used when the admin chose no model. There is no built-in default: the choice is yours. */
  defaultModel: string;
  timeoutMs?: number;
  /** Reasoning models spend the token budget thinking and return cut JSON: off unless asked. */
  reasoning?: boolean;
  fetch?: typeof fetch;
}

/** An OpenAI-dialect gateway with a JSON-schema response format. No SDK: it is one POST. */
export function createGatewayProvider(options: GatewayOptions): AiProvider {
  const send = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    defaultModel: options.defaultModel,
    async complete(request: CompletionRequest, call: CallOptions = {}): Promise<CompletionResult> {
      const body: Record<string, unknown> = {
        model: request.model,
        max_tokens: request.maxOutputTokens,
        temperature: request.temperature,
        messages: [
          { role: "system", content: request.system },
          ...request.messages.map(toWireMessage),
        ],
        response_format: {
          type: "json_schema",
          json_schema: { name: request.schemaName, strict: true, schema: request.schema },
        },
      };
      if (request.tools && request.tools.length > 0)
        body.tools = request.tools.map((tool) => ({
          type: "function",
          function: {
            name: tool.name,
            description: tool.description,
            parameters: tool.inputSchema,
          },
        }));
      if (options.reasoning !== true) body.reasoning = { enabled: false };
      if (call.onText) {
        body.stream = true;
        body.stream_options = { include_usage: true };
      }
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;

      let response: Response;
      try {
        response = await send(options.url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal,
        });
      } catch (error) {
        const aborted =
          error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        throw new AiProviderError(
          aborted ? "timeout" : "unavailable",
          aborted ? "gateway timeout" : "gateway unreachable",
          {
            cause: error,
          },
        );
      }
      // Only the status goes into the error: a body can echo the prompt, which holds what the user typed.
      if (response.status === 400 || response.status === 404)
        throw new AiProviderError("model_unknown", `gateway ${response.status}`);
      if (response.status === 401 || response.status === 403)
        throw new AiProviderError("refused", `gateway ${response.status}`);
      if (!response.ok) throw new AiProviderError("unavailable", `gateway ${response.status}`);

      // A gateway that ignores `stream` answers with a plain body, which is read as before.
      if (isEventStream(response))
        return parseCompletion(await assembleStream(response, call.onText), request.model);
      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        throw new AiProviderError("invalid_response", "gateway body", { cause: error });
      }
      return parseCompletion(payload, request.model);
    },
  };
}

/** The OpenAI dialect of a turn: an assistant turn that asked for tools carries `tool_calls`, a tool result is its own role. */
function toWireMessage(message: ChatMessage): Record<string, unknown> {
  if (message.role === "tool")
    return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  if (message.role === "assistant" && message.toolCalls?.length)
    return {
      role: "assistant",
      content: message.content === "" ? null : message.content,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.input) },
      })),
    };
  return { role: message.role, content: message.content };
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/** The chunks of a streamed answer, put back into the shape of a plain one. */
async function assembleStream(
  response: Response,
  onText: ((text: string) => void) | undefined,
): Promise<unknown> {
  let content = "";
  let model: unknown;
  let usage: unknown;
  let isFinished = false;
  const tools: { id?: string; function: { name?: string; arguments: string } }[] = [];
  for await (const { data } of readServerSentEvents(response.body)) {
    if (data === "[DONE]") {
      isFinished = true;
      break;
    }
    let chunk: Record<string, unknown>;
    try {
      chunk = record(JSON.parse(data));
    } catch (error) {
      throw new AiProviderError("invalid_response", "gateway stream chunk", { cause: error });
    }
    // It had started answering: what it did may be billed.
    if (chunk.error) throw new AiProviderError("invalid_response", "gateway stream error");
    model ??= chunk.model;
    usage = chunk.usage ?? usage;
    const choice = record(Array.isArray(chunk.choices) ? chunk.choices[0] : undefined);
    if (typeof choice.finish_reason === "string") isFinished = true;
    const delta = record(choice.delta);
    if (typeof delta.content === "string" && delta.content !== "") {
      content += delta.content;
      onText?.(content);
    }
    for (const entry of Array.isArray(delta.tool_calls) ? delta.tool_calls : []) {
      const piece = record(entry);
      const fn = record(piece.function);
      const slot = (tools[typeof piece.index === "number" ? piece.index : 0] ??= {
        function: { arguments: "" },
      });
      if (typeof piece.id === "string") slot.id = piece.id;
      if (typeof fn.name === "string") slot.function.name = fn.name;
      if (typeof fn.arguments === "string") slot.function.arguments += fn.arguments;
    }
  }
  if (!isFinished) throw new AiProviderError("invalid_response", "the stream ended early");
  return {
    model,
    usage,
    choices: [{ message: { content, tool_calls: tools.filter(Boolean) } }],
  };
}

function parseToolCalls(message: Record<string, unknown>): ToolCall[] {
  const raw = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const calls: ToolCall[] = [];
  for (const entry of raw) {
    const call = record(entry);
    const fn = record(call.function);
    if (typeof call.id !== "string" || typeof fn.name !== "string") continue;
    let input: unknown = {};
    try {
      input = JSON.parse(typeof fn.arguments === "string" ? fn.arguments : "{}");
    } catch {
      // Arguments that are not JSON stay an empty object: the tool's schema refuses it and the model is told.
    }
    calls.push({ id: call.id, name: fn.name, input });
  }
  return calls;
}

function parseCompletion(payload: unknown, model: string): CompletionResult {
  const root = record(payload);
  const choices = Array.isArray(root.choices) ? root.choices : [];
  const message = record(record(choices[0]).message);
  const toolCalls = parseToolCalls(message);
  const content = typeof message.content === "string" ? message.content : "";
  if (toolCalls.length === 0 && content.trim() === "")
    throw new AiProviderError("invalid_response", "no content");
  const usage = record(root.usage);
  const count = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  return {
    content,
    model: typeof root.model === "string" ? root.model : model,
    inputTokens: count(usage.prompt_tokens),
    outputTokens: count(usage.completion_tokens),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
  };
}

/** Stands in when no key is set: every call says so, nothing leaves the machine, and the rest of the process still runs. */
export function createUnconfiguredProvider(defaultModel: string): AiProvider {
  return {
    defaultModel,
    async complete() {
      throw new AiProviderError("not_configured", "no AI API key is set");
    },
  };
}

type Env = Record<string, string | undefined>;

/**
 * Provider from the environment. `AI_PROVIDER=fake` (development and tests only; a deployed environment refuses it),
 * `anthropic` with `ANTHROPIC_API_KEY` and `AI_MODEL`, or `gateway` with `AI_GATEWAY_API_KEY`, `AI_GATEWAY_URL` and
 * `AI_MODEL`. In development with no provider named and no gateway key the fake is used so screens work offline; deployed
 * without a key every call fails friendly instead of stopping the process.
 */
export function loadAiProvider(env: Env, isDeployed: boolean): AiProvider {
  const requested = env.AI_PROVIDER;
  if (
    requested !== undefined &&
    requested !== "fake" &&
    requested !== "gateway" &&
    requested !== "anthropic"
  )
    throw new Error('AI_PROVIDER must be "fake", "gateway" or "anthropic"');
  if (requested === "fake" && isDeployed)
    throw new Error("AI_PROVIDER=fake is only for development and tests");
  const apiKey = requested === "anthropic" ? env.ANTHROPIC_API_KEY : env.AI_GATEWAY_API_KEY;
  const model = env.AI_MODEL;
  if (requested === "fake" || (requested === undefined && !apiKey && !isDeployed))
    return createFakeProvider();
  if (!model) throw new Error("AI_MODEL is required: the kit has no built-in default model");
  if (!apiKey) return createUnconfiguredProvider(model);
  if (requested === "anthropic") return createAnthropicProvider({ apiKey, defaultModel: model });
  const url = env.AI_GATEWAY_URL;
  if (!url) throw new Error("AI_GATEWAY_URL is required with a gateway key");
  return createGatewayProvider({
    apiKey,
    url,
    defaultModel: model,
    reasoning: env.AI_REASONING === "default",
  });
}
