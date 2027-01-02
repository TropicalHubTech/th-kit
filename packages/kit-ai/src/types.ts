import type { ToolSpec } from "@tropicalhub/kit-tools";
import type { CachedTokens, Pricing } from "./pricing.ts";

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
      /** `CompletionResult.replay` of that turn, handed back to the provider that gave it. */
      replay?: unknown;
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

export interface CompletionResult extends CachedTokens {
  /** The model's text (JSON). */
  content: string;
  model: string;
  /**
   * The whole prompt, what the cache served or took included (`CachedTokens`). Null when the gateway did not report usage:
   * the cost is then the reserved estimate.
   */
  inputTokens: number | null;
  outputTokens: number | null;
  /**
   * What the call cost, when the provider metered it and knows better than the price of `model`: a call that ran other models
   * inside, or cached tokens priced apart. The loop, the log of a run and the ledger are charged this instead.
   */
  costMicros?: number;
  /** The tools the model asked for instead of answering (then `content` may be empty). */
  toolCalls?: ToolCall[];
  /**
   * What the provider needs back, unchanged, to go on after this turn's tools (the Messages API: its content blocks, the
   * reasoning among them). Opaque to everyone else; the tool loop carries it on the assistant message.
   */
  replay?: unknown;
  /** Model calls this one result took, when the provider ran the loop itself (`CallOptions.toolHost`). Absent: one. */
  steps?: number;
}

/**
 * The host's side of a request with tools, for a provider that runs the loop itself (a subscription). `runToolLoop` passes it; a
 * provider that answers one call at a time ignores it and returns `toolCalls`.
 */
export interface ToolHost {
  /**
   * Checks and runs one tool the model asked for in model call `step`, hooks included. Never rejects. The tool is given `stop`
   * and does not start once it has aborted. It is waited for until `abandon` aborts, the end of the whole run: then the answer
   * comes at once and the tool counts as failed.
   */
  run(
    call: ToolCall,
    step: number,
    signals: { stop: AbortSignal; abandon: AbortSignal },
  ): Promise<{ content: string; isError: boolean }>;
  /** Most model calls left: the last one cannot ask for tools. */
  maxSteps: number;
  /** Most tools the run may ask for. */
  maxToolCalls: number;
  /** Most tools run for one answer of the model; the ones past it are answered with an error. */
  maxToolCallsPerStep: number;
  /** Characters of the longest result the model is given. */
  maxToolResultChars: number;
  /** Once input and output tokens reach this, no more tools run and the model is not asked again. */
  maxTokens?: number | undefined;
}

export interface CallOptions {
  signal?: AbortSignal | undefined;
  /**
   * Streams the answer: called while it is written with ALL the text of the current attempt so far (a snapshot, not a delta), so
   * a new attempt or a new step of a loop simply replaces what came before; an empty string takes it back. The result, its
   * usage and its errors are the same as without it, and a call that fails leaves what was streamed to be discarded. A
   * provider that cannot stream never calls it. It must not throw.
   */
  onText?: ((text: string) => void) | undefined;
  /** Runs the tools of `CompletionRequest.tools` for a provider that holds the loop itself. */
  toolHost?: ToolHost | undefined;
}

export interface AiProvider {
  /** Model used when the admin chose none. */
  readonly defaultModel: string;
  /** What this provider's models cost, when it knows (a catalog's, a router's). Used when the caller gives no pricing. */
  readonly pricing?: Pricing | undefined;
  /** Set when nothing is paid per call (a subscription, a local server): a model without a price is then not refused. */
  readonly isCovered?: boolean | undefined;
  /** One paid call. Never retried by the caller: a repeat would be charged twice. `options.onText` streams it. */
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
  | "invalid_response"
  /** A metered call for a model no source gives a price for: refused before anything was sent. */
  | "price_unknown";

/** After these the provider may have run the model: the reserved cost is kept instead of released. */
export const MAYBE_CHARGED: readonly AiErrorCode[] = ["timeout", "invalid_response"];

/** What a run that gave no answer had already used, when the provider knows. */
export interface SpentUsage {
  inputTokens: number;
  outputTokens: number;
  /** Model calls made. */
  steps: number;
  /** Set when the provider knows the cost better than the price of the model (a subscription: zero). */
  costMicros?: number;
}

export class AiProviderError extends Error {
  spent?: SpentUsage;
  /** Epoch milliseconds the provider asked to wait until, when it said: a limit of a subscription, or a 429 with `Retry-After`. */
  retryAt?: number;
  /** The window of a subscription's limit as the program wrote it: `five_hour`, `seven_day`, `seven_day_opus`. */
  limitWindow?: string;
  /** Set when the allowance of a subscription ran out, which a passing overload is not. */
  isUsageLimit?: boolean;

  constructor(
    readonly code: AiErrorCode,
    message?: string,
    options?: ErrorOptions,
  ) {
    super(message ?? code, options);
    this.name = "AiProviderError";
  }
}

/** A run the provider holds was stopped at a limit of its `ToolHost`. */
export class ToolLimitError extends AiProviderError {
  constructor(readonly limit: "steps" | "tool_calls" | "tokens") {
    super("invalid_response", "The run was stopped at a limit of its tools.");
    this.name = "ToolLimitError";
  }
}
