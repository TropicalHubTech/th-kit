import { createFakeProvider } from "./fake.ts";
import { withRetryAfter } from "./limit.ts";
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

/** How the endpoint takes the JSON Schema of the answer: a strict schema, a JSON object with the schema in the prompt, or `auto` (the strict schema first, the object when the endpoint answers 400 or 422). */
export type GatewayFormat = "json_schema" | "json_object" | "auto";

export interface GatewayOptions {
  apiKey: string;
  /** Full URL of an OpenAI-dialect `/chat/completions` endpoint. */
  url: string;
  /** Tried when the first address refuses the key (401, 403), as a subscription address beside another. */
  fallbackUrl?: string;
  /** Used when the admin chose no model. There is no built-in default: the choice is yours. */
  defaultModel: string;
  timeoutMs?: number;
  /** Reasoning models spend the token budget thinking and return cut JSON: off unless asked. */
  reasoning?: boolean;
  /** How the endpoint takes the JSON Schema: `json_schema` (default), `json_object` across every model, or `auto`. */
  format?: GatewayFormat;
  /** Headers of one call, such as a session of the conversation. Asked once for each call and shared by its attempts. */
  headers?: () => Record<string, string>;
  /** Extra fields of the request body, for a dialect that asks for them. */
  body?: Record<string, unknown>;
  /** The name of the output limit: `max_tokens` (default), or `max_completion_tokens` where the first is deprecated. */
  maxTokensField?: "max_tokens" | "max_completion_tokens";
  /** Leaves `temperature` out, for models that only take their own default. */
  omitTemperature?: boolean;
  fetch?: typeof fetch;
  /**
   * Makes the provider stream: `readGatewayStream` from "@tropicalhub/kit-ai/streaming". Without it `onText` is never called.
   */
  readStream?: GatewayStreamReader | undefined;
}

/** A streamed answer put back into the shape of a plain body; undefined when the response is not a stream. */
export type GatewayStreamReader = (
  response: Response,
  onText: ((text: string) => void) | undefined,
) => Promise<unknown> | undefined;

const JSON_RULE = (schema: unknown): string =>
  `Reply with a single JSON object and nothing else, matching exactly this JSON Schema (it describes the answer and is never the answer):\n${JSON.stringify(schema)}`;

class HttpStatus extends Error {
  readonly status: number;
  constructor(readonly response: Response) {
    super(`gateway ${response.status}`);
    this.status = response.status;
  }
}

const failureOf = (status: number): AiProviderError => {
  if (status === 400 || status === 404 || status === 422)
    return new AiProviderError("model_unknown", `gateway ${status}`);
  if (status === 401 || status === 403) return new AiProviderError("refused", `gateway ${status}`);
  return new AiProviderError("unavailable", `gateway ${status}`);
};

/** An OpenAI-dialect gateway with a JSON-schema response format. No SDK: it is one POST. */
export function createGatewayProvider(options: GatewayOptions): AiProvider {
  const send = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  /** After the fallback address answers, it is the one used for the rest of the process. */
  let activeUrl = options.url;
  /** Models that refused the strict schema once: they go straight to the JSON object with the schema in the prompt. */
  const withoutSchema = new Set<string>();

  const bodyOf = (
    request: CompletionRequest,
    format: "json_schema" | "json_object",
    call: CallOptions,
  ): Record<string, unknown> => {
    const system =
      format === "json_schema"
        ? request.system
        : `${request.system}\n\n${JSON_RULE(request.schema)}`;
    const body: Record<string, unknown> = {
      model: request.model,
      [options.maxTokensField ?? "max_tokens"]: request.maxOutputTokens,
      ...(options.omitTemperature ? {} : { temperature: request.temperature }),
      messages: [{ role: "system", content: system }, ...request.messages.map(toWireMessage)],
      response_format:
        format === "json_schema"
          ? {
              type: "json_schema",
              json_schema: { name: request.schemaName, strict: true, schema: request.schema },
            }
          : { type: "json_object" },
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
    Object.assign(body, options.body);
    if (options.reasoning !== true) body.reasoning = { enabled: false };
    if (call.onText && options.readStream) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }
    return body;
  };

  const attempt = async (
    request: CompletionRequest,
    format: "json_schema" | "json_object",
    url: string,
    headers: Record<string, string>,
    call: CallOptions,
  ): Promise<CompletionResult> => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await send(url, {
        method: "POST",
        headers,
        body: JSON.stringify(bodyOf(request, format, call)),
        signal,
      });
    } catch (error) {
      const aborted =
        error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      throw new AiProviderError(
        aborted ? "timeout" : "unavailable",
        aborted ? "gateway timeout" : "gateway unreachable",
        { cause: error },
      );
    }
    // Only the status goes into the error: a body can echo the prompt, which holds what the user typed.
    if (!response.ok) throw new HttpStatus(response);
    // A gateway that ignores `stream` answers with a plain body, which is read as before.
    const streamed = options.readStream?.(response, call.onText);
    if (streamed) return parseCompletion(await streamed, request.model);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      throw new AiProviderError("invalid_response", "gateway body", { cause: error });
    }
    return parseCompletion(payload, request.model);
  };

  return {
    defaultModel: options.defaultModel,
    async complete(request: CompletionRequest, call: CallOptions = {}): Promise<CompletionResult> {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
        ...options.headers?.(),
      };
      const format = options.format ?? "json_schema";
      const formats: ("json_schema" | "json_object")[] =
        format === "auto"
          ? withoutSchema.has(request.model)
            ? ["json_object"]
            : ["json_schema", "json_object"]
          : [format];
      const urls =
        options.fallbackUrl && activeUrl === options.url
          ? [activeUrl, options.fallbackUrl]
          : [activeUrl];
      let lastStatus = 0;
      for (const [urlIndex, url] of urls.entries()) {
        for (const [formatIndex, wireFormat] of formats.entries()) {
          try {
            const result = await attempt(request, wireFormat, url, headers, call);
            activeUrl = url;
            return result;
          } catch (error) {
            if (!(error instanceof HttpStatus)) throw error;
            lastStatus = error.status;
            const canFallbackSchema =
              wireFormat === "json_schema" && formatIndex + 1 < formats.length;
            if (canFallbackSchema && (error.status === 400 || error.status === 422)) {
              withoutSchema.add(request.model);
              continue;
            }
            const canFallbackUrl = urlIndex + 1 < urls.length;
            if (canFallbackUrl && (error.status === 401 || error.status === 403)) break;
            throw withRetryAfter(failureOf(error.status), error.response);
          }
        }
      }
      throw failureOf(lastStatus);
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

export const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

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
      throw new AiProviderError("not_configured", "no gateway API key is set");
    },
  };
}

type Env = Record<string, string | undefined>;

/**
 * Provider from the environment. `AI_PROVIDER=fake` (development and tests only; a deployed environment refuses it) or
 * `gateway` with `AI_GATEWAY_API_KEY`, `AI_GATEWAY_URL` and `AI_MODEL`. In development without a key the fake is used so
 * screens work offline; deployed without a key every call fails friendly instead of stopping the process.
 */
export function loadAiProvider(
  env: Env,
  isDeployed: boolean,
  options: Pick<GatewayOptions, "readStream"> = {},
): AiProvider {
  const requested = env.AI_PROVIDER;
  if (requested !== undefined && requested !== "fake" && requested !== "gateway")
    throw new Error('AI_PROVIDER must be "fake" or "gateway"');
  if (requested === "fake" && isDeployed)
    throw new Error("AI_PROVIDER=fake is only for development and tests");
  const apiKey = env.AI_GATEWAY_API_KEY;
  const model = env.AI_MODEL;
  if (requested === "fake" || (requested === undefined && !apiKey && !isDeployed))
    return createFakeProvider();
  if (!model) throw new Error("AI_MODEL is required: the kit has no built-in default model");
  if (!apiKey) return createUnconfiguredProvider(model);
  const url = env.AI_GATEWAY_URL;
  if (!url) throw new Error("AI_GATEWAY_URL is required with a gateway key");
  return createGatewayProvider({
    apiKey,
    url,
    defaultModel: model,
    reasoning: env.AI_REASONING === "default",
    readStream: options.readStream,
  });
}
