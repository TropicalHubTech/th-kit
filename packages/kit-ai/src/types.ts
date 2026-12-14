import type { ToolSpec } from "@tropicalhub/kit-tools";

// What a model provider is, as far as assistants are concerned: one call that returns text. The real one speaks to an
// HTTP gateway, the fake one answers from a script; the rest of the package never knows which.

/** The model asking for one tool. `input` is parsed JSON, untrusted until the tool's schema accepts it. */
export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export type ChatMessage =
  | {
      role: "user" | "assistant";
      content: string;
      /** An assistant turn that asked for tools (its text may be empty). */
      toolCalls?: ToolCall[];
    }
  /** What a tool returned, handed back to the model as DATA. */
  | { role: "tool"; content: string; toolCallId: string; toolName: string };

export interface CompletionRequest {
  model: string;
  system: string;
  messages: ChatMessage[];
  /** Name and JSON schema of the answer (the gateway enforces it; the base validates it again). */
  schemaName: string;
  schema: Record<string, unknown>;
  maxOutputTokens: number;
  temperature: number;
  /** Tools the model may ask for instead of answering. Absent: a plain answer. */
  tools?: ToolSpec[];
}

export interface CompletionResult {
  /** The model's text (JSON). */
  content: string;
  model: string;
  /** Null when the gateway did not report usage: the cost is then the reserved estimate. */
  inputTokens: number | null;
  outputTokens: number | null;
  /**
   * What the call cost, when the provider metered it and knows better than the price of `model`: a call that ran other models
   * inside, or cached tokens priced apart. The loop, the log of a run and the ledger are charged this instead.
   */
  costMicros?: number;
  /** The tools the model asked for instead of answering (then `content` may be empty). */
  toolCalls?: ToolCall[];
}

export interface CallOptions {
  signal?: AbortSignal | undefined;
}

export interface AiProvider {
  /** Model used when the admin chose none. */
  readonly defaultModel: string;
  /** One paid call. Never retried by the caller: a repeat would be charged twice. */
  complete(request: CompletionRequest, options?: CallOptions): Promise<CompletionResult>;
}

export type AiErrorCode =
  /** No key (or the provider is not set up): nothing was sent. */
  | "not_configured"
  /** The gateway does not know the model (400 or 404): nothing was charged. */
  | "model_unknown"
  /** The gateway said no (401, 403): nothing was charged. */
  | "refused"
  /** Rate limit or server error (429, 5xx), or the network: nothing was charged. */
  | "unavailable"
  /** No answer in time: the model may have run, so the reserved cost stays. */
  | "timeout"
  /** An answer came but it is not a chat completion: the model may have run, so the reserved cost stays. */
  | "invalid_response";

/** After these the provider may have run the model: the reserved cost is kept instead of released. */
export const MAYBE_CHARGED: readonly AiErrorCode[] = ["timeout", "invalid_response"];

export class AiProviderError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message?: string,
    options?: ErrorOptions,
  ) {
    super(message ?? code, options);
    this.name = "AiProviderError";
  }
}
