import { QueueDeclarationError } from "./errors.ts";
import type {
  BackoffPolicy,
  JobContext,
  JobDefinition,
  JobOutcome,
  PayloadSchema,
} from "./types.ts";

export const DEFAULT_QUEUE = "default";
export const DEFAULT_TIMEOUT_MS = 5 * 60_000;
export const DEFAULT_BACKOFF: BackoffPolicy = { baseMs: 1_000, maxMs: 5 * 60_000 };

const KIND_PATTERN = /^[a-z][a-z0-9._:-]{0,99}$/;
const QUEUE_PATTERN = /^[a-z][a-z0-9_-]{0,49}$/;

export interface JobSpec<P, R> {
  /** Unique name of the job, stored with every row: `mail.send`, `report.build`. */
  kind: string;
  /** Which queue (own claim loop and own pool) runs it. Default `default`. */
  queue?: string;
  /** Validates the payload at enqueue and again before the handler runs. Throw to reject. */
  schema: PayloadSchema<P>;
  handler: (context: JobContext<P>) => Promise<R> | R;
  /**
   * Maximum attempts. 1 (the default) means never retried automatically, not even after a crash: right for anything that
   * must not run twice (a paid call). More than 1 declares the handler safe to repeat.
   */
  attempts?: number;
  backoff?: BackoffPolicy;
  /** The handler is aborted (its `signal`) after this long. Default 5 minutes. */
  timeoutMs?: number;
  /** The payload holds a secret: it is wiped once the job reaches a final state. */
  sensitivePayload?: boolean;
  /** Called with the typed outcome (succeeded with the handler's result, retrying, dead) after the state was stored. */
  onOutcome?: (outcome: JobOutcome<P, R>) => void | Promise<void>;
}

function fail(kind: string, problem: string, fix: string): never {
  throw new QueueDeclarationError(`defineJob("${kind}"): ${problem}. ${fix}`);
}

/**
 * Declares a job. The declaration is validated here, so a wrong one fails at boot, not at the first run:
 * `const sendReceipt = defineJob({ kind: "receipt.send", schema: parseReceipt, handler: async ({ payload }) => { ... } })`.
 */
export function defineJob<P, R = void>(spec: JobSpec<P, R>): JobDefinition<P, R> {
  const { kind } = spec;
  if (typeof kind !== "string" || !KIND_PATTERN.test(kind))
    fail(
      String(kind),
      "kind must start with a lowercase letter and use only a-z, 0-9, dot, colon, dash or underscore",
      'Use a name like "mail.send".',
    );
  const queue = spec.queue ?? DEFAULT_QUEUE;
  if (!QUEUE_PATTERN.test(queue))
    fail(kind, `queue "${queue}" is not a valid name`, 'Use lowercase letters, like "default".');
  const attempts = spec.attempts ?? 1;
  if (!Number.isInteger(attempts) || attempts < 1)
    fail(kind, `attempts must be an integer >= 1, got ${attempts}`, "Use 1 for never retried.");
  const backoff = spec.backoff ?? DEFAULT_BACKOFF;
  if (!(backoff.baseMs > 0) || !(backoff.maxMs >= backoff.baseMs))
    fail(
      kind,
      "backoff needs baseMs > 0 and maxMs >= baseMs",
      "Example: { baseMs: 1000, maxMs: 60000 }.",
    );
  const timeoutMs = spec.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!(timeoutMs > 0)) fail(kind, `timeoutMs must be > 0, got ${timeoutMs}`, "Use milliseconds.");
  if (typeof spec.handler !== "function")
    fail(kind, "handler is missing", "Pass handler: async (context) => { ... }.");
  const schema = spec.schema;
  const parse =
    typeof schema === "function"
      ? schema
      : schema && typeof schema.parse === "function"
        ? (value: unknown) => schema.parse(value)
        : fail(
            kind,
            "schema is missing",
            "Pass a function or an object with parse(value) that throws on invalid input.",
          );
  const handler = spec.handler;
  return {
    kind,
    queue,
    attempts,
    backoff,
    timeoutMs,
    sensitivePayload: spec.sensitivePayload ?? false,
    parse,
    run: async (context) => await handler(context),
    ...(spec.onOutcome ? { onOutcome: spec.onOutcome } : {}),
  };
}

export interface JobRegistry {
  get(kind: string): JobDefinition | undefined;
  has(kind: string): boolean;
  kinds(queue?: string): string[];
  queues(): string[];
  all(): JobDefinition[];
}

/** The set of jobs a process handles. Fails loud on a duplicate kind, naming both queues. */
export function createJobRegistry(jobs: readonly JobDefinition<unknown, unknown>[]): JobRegistry {
  const byKind = new Map<string, JobDefinition>();
  for (const job of jobs as readonly JobDefinition[]) {
    const existing = byKind.get(job.kind);
    if (existing)
      throw new QueueDeclarationError(
        `Job kind "${job.kind}" is declared twice (queues "${existing.queue}" and "${job.queue}"). Kinds are unique: rename one.`,
      );
    byKind.set(job.kind, job);
  }
  const all = [...byKind.values()];
  return {
    get: (kind) => byKind.get(kind),
    has: (kind) => byKind.has(kind),
    kinds: (queue) => all.filter((job) => !queue || job.queue === queue).map((job) => job.kind),
    queues: () => [...new Set(all.map((job) => job.queue))],
    all: () => all,
  };
}
