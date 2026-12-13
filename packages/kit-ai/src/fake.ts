import {
  AiProviderError,
  type AiProvider,
  type CallOptions,
  type CompletionRequest,
  type CompletionResult,
} from "./types.ts";

// A deterministic provider for development and tests. It answers from a script or, when there is none, with the plainest
// value that fits the schema. It never obeys instructions found in user text; a test that needs a model that DID obey
// scripts that answer and checks that the base stops it.

/** A scripted turn in which the model asks for tools instead of answering (`askForTools({ name, input })`). */
export class FakeToolCalls {
  constructor(readonly calls: readonly { name: string; input: unknown }[]) {}
}
export const askForTools = (...calls: { name: string; input: unknown }[]): FakeToolCalls =>
  new FakeToolCalls(calls);

/** A scripted turn that streams `partial` and then fails (`failMidStream('{"reply":"Hal')`). */
export class FakeStreamFailure {
  constructor(
    readonly partial: string,
    readonly error: AiProviderError,
  ) {}
}
export const failMidStream = (
  partial: string,
  error: AiProviderError = new AiProviderError("invalid_response", "the stream was cut"),
): FakeStreamFailure => new FakeStreamFailure(partial, error);

export type FakeResponse =
  | FakeToolCalls
  | FakeStreamFailure
  | string
  | Record<string, unknown>
  | AiProviderError
  | ((request: CompletionRequest) => string | Record<string, unknown>);

export interface FakeProvider extends AiProvider {
  /** Every request received, in order (the test reads the prompt and the model from here). */
  readonly calls: CompletionRequest[];
  /** The next calls answer these, one each. After the script runs out the default answer applies. */
  script(...responses: FakeResponse[]): void;
  reset(): void;
}

export interface FakeProviderOptions {
  defaultModel?: string;
  /** Waits this long before answering (development: shows the pending state). */
  latencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** A call with `onText` streams its answer in pieces of this many characters. Default 8. */
  chunkCharacters?: number;
  /** Waits this long before each piece (development: shows the answer being written). */
  chunkDelayMs?: number;
  /** Answers every call that has nothing scripted (instead of the plain schema-shaped value). A script still wins. */
  respond?: (request: CompletionRequest) => string | Record<string, unknown>;
}

/** A value that fits the schema, the plainest one: what a well-behaved model says when nothing is scripted. */
export function fillSchema(schema: Record<string, unknown>): unknown {
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (type === "object") {
    const properties = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    return Object.fromEntries(
      Object.entries(properties).map(([name, child]) => [name, fillSchema(child)]),
    );
  }
  if (type === "array") return [];
  if (type === "string") return "ok";
  if (type === "integer" || type === "number") return 0;
  if (type === "boolean") return true;
  return null;
}

const promptCharacters = (request: CompletionRequest): number => {
  let total = request.system.length;
  for (const message of request.messages) total += message.content.length;
  return total;
};

export function createFakeProvider(options: FakeProviderOptions = {}): FakeProvider {
  const calls: CompletionRequest[] = [];
  const queue: FakeResponse[] = [];
  const size = Math.max(1, options.chunkCharacters ?? 8);
  const stream = async (content: string, call: CallOptions) => {
    if (!call.onText) return;
    for (let end = 0; end < content.length;) {
      end = Math.min(content.length, end + size);
      if (options.chunkDelayMs) await Bun.sleep(options.chunkDelayMs);
      if (call.signal?.aborted) throw new AiProviderError("timeout", "aborted");
      call.onText(content.slice(0, end));
    }
  };
  return {
    defaultModel: options.defaultModel ?? "fake/default",
    calls,
    script: (...responses) => void queue.push(...responses),
    reset: () => {
      calls.length = 0;
      queue.length = 0;
    },
    async complete(request: CompletionRequest, call: CallOptions = {}): Promise<CompletionResult> {
      calls.push(structuredClone(request));
      if (options.latencyMs) await Bun.sleep(options.latencyMs);
      if (call.signal?.aborted) throw new AiProviderError("timeout", "aborted");
      const next = queue.shift();
      if (next instanceof AiProviderError) throw next;
      if (next instanceof FakeStreamFailure) {
        await stream(next.partial, call);
        throw next.error;
      }
      const inputTokens = options.inputTokens ?? Math.ceil(promptCharacters(request) / 4);
      if (next instanceof FakeToolCalls)
        return {
          content: "",
          model: request.model,
          inputTokens,
          outputTokens: options.outputTokens ?? 20,
          toolCalls: next.calls.map((toolCall, index) => ({
            id: `fake-call-${calls.length}-${index}`,
            name: toolCall.name,
            input: toolCall.input,
          })),
        };
      const answer =
        typeof next === "function"
          ? next(request)
          : (next ?? options.respond?.(request) ?? fillSchema(request.schema));
      const content = typeof answer === "string" ? answer : JSON.stringify(answer);
      await stream(content, call);
      return {
        content,
        model: request.model,
        inputTokens,
        outputTokens: options.outputTokens ?? Math.ceil(content.length / 4),
      };
    },
  };
}
