// Declarative scheduled runs on kit-queue: a cron/interval entry enqueues a job whose handler starts a workflow run or
// answers an assistant. The queue keeps one job per tick (idempotency key by schedule name + tick), so several processes
// agree, and the job history and workflow log stay as the record of what ran.
import {
  defineJob,
  defineRecurring,
  type JobDefinition,
  type JobRecord,
  type RecurringDefinition,
} from "@tropicalhub/kit-queue";
import {
  answer,
  type AiProvider,
  type AnswerUsage,
  type Assistant,
  type CostLedger,
  type Pricing,
  type ToolContext,
} from "@tropicalhub/kit-ai";
import { RunAlreadyExistsError } from "./errors.ts";
import type { WorkflowQueue } from "./queue.ts";

export interface ScheduleSpec {
  /** Unique schedule name; it is part of the tick key and the default workflow run id prefix. */
  name: string;
  /** Five-field cron expression, evaluated in `timeZone`. Give this or everyMs. */
  cron?: string;
  /** Fixed interval in ms (at least 1000). Give this or cron. */
  everyMs?: number;
  /** IANA time zone for cron. Default UTC. */
  timeZone?: string;
  queue?: string;
  attempts?: number;
  timeoutMs?: number;
}

export interface ScheduledRunContext {
  job: JobRecord;
  signal: AbortSignal;
}

export interface ScheduledRun {
  readonly name: string;
  readonly schedule: string;
  readonly job: JobDefinition<Record<string, never>, unknown>;
  readonly recurring: RecurringDefinition<Record<string, never>>;
}

const NAME = /^[a-z][a-z0-9._-]{0,60}$/;
const anyObject = (value: unknown): Record<string, never> => {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error("a scheduled job payload must be an object");
  return {};
};
const renderValue = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.reply === "string") return record.reply;
    if (typeof record.text === "string") return record.text;
  }
  return JSON.stringify(value);
};

/** Declares one scheduled job on kit-queue: the job to register in the worker and the recurring entry in the scheduler. */
export function defineScheduledRun<Result>(
  spec: ScheduleSpec & {
    run(context: ScheduledRunContext): Promise<Result> | Result;
  },
): ScheduledRun {
  if (!NAME.test(spec.name))
    throw new TypeError(
      "scheduled run: name must start with a lowercase letter and use a-z, 0-9, dot, dash or underscore (max 61 chars)",
    );
  const job = defineJob<Record<string, never>, Result>({
    kind: `schedule.${spec.name}`,
    ...(spec.queue ? { queue: spec.queue } : {}),
    ...(spec.attempts === undefined ? {} : { attempts: spec.attempts }),
    ...(spec.timeoutMs === undefined ? {} : { timeoutMs: spec.timeoutMs }),
    schema: anyObject,
    handler: (context) => spec.run({ job: context.job, signal: context.signal }),
  });
  const payload: Record<string, never> = {};
  const recurring = defineRecurring<Record<string, never>>({
    name: spec.name,
    job,
    ...(spec.cron === undefined ? {} : { cron: spec.cron }),
    ...(spec.everyMs === undefined ? {} : { everyMs: spec.everyMs }),
    ...(spec.timeZone === undefined ? {} : { timeZone: spec.timeZone }),
    payload,
  });
  return { name: spec.name, schedule: recurring.schedule, job, recurring };
}

export interface ScheduledWorkflowSpec<Input> extends ScheduleSpec {
  /** Builds the run input on each tick. */
  input(context: ScheduledRunContext): Input | Promise<Input>;
  /** Run id; default `${name}:${job.id}` so the same tick can never start two runs. */
  runId?(context: ScheduledRunContext): string;
  version?: string;
}

/** Schedules a workflow start on each cron/interval tick; the job history and the workflow event log are the record. */
export function scheduledWorkflow<Input>(
  workflowQueue: WorkflowQueue,
  spec: ScheduledWorkflowSpec<Input>,
): ScheduledRun {
  return defineScheduledRun<{ runId: string; duplicate?: boolean }>({
    ...spec,
    async run(context) {
      const runId = spec.runId?.(context) ?? `${spec.name}:${context.job.id}`;
      const input = await spec.input(context);
      try {
        await workflowQueue.start({
          runId,
          input,
          ...(spec.version === undefined ? {} : { version: spec.version }),
        });
        return { runId };
      } catch (error) {
        if (error instanceof RunAlreadyExistsError) return { runId, duplicate: true };
        throw error;
      }
    },
  });
}

export interface ScheduledAssistantSuccess<Output> {
  runId: string;
  text: string;
  value: Output;
  usage: AnswerUsage;
}

export interface ScheduledAssistantFailure {
  runId: string;
  code: string;
  detail?: string;
}

export interface ScheduledAssistantSpec<
  Output,
  Context extends ToolContext = ToolContext,
> extends ScheduleSpec {
  assistant: Assistant<Output, Context, any>;
  provider: AiProvider;
  ledger: CostLedger;
  pricing?: Pricing;
  /** The prompt for each tick, or a function of the job. */
  question: string | ((context: ScheduledRunContext) => string);
  /** Tool context; default `{ principal: null }`. */
  context?: Context | ((context: ScheduledRunContext) => Context);
  /** Text shown for a successful answer; default a reply/text field or JSON. */
  text?: (value: Output) => string;
  /** Where the answer goes (Slack, e-mail, a report table); awaited before the job finishes. */
  onResult?: (result: ScheduledAssistantSuccess<Output>) => void | Promise<void>;
  /** Told when the model, budget or screen failed; the job then fails with the code. */
  onFailure?: (result: ScheduledAssistantFailure) => void | Promise<void>;
}

/** Schedules one assistant answer per tick; the queue job history is the record of each run. */
export function scheduledAssistant<Output, Context extends ToolContext = ToolContext>(
  spec: ScheduledAssistantSpec<Output, Context>,
): ScheduledRun {
  if (spec.attempts !== undefined && spec.attempts > 1)
    throw new TypeError(
      "scheduledAssistant: attempts must stay 1 (a paid model call must not be repeated on its own)",
    );
  return defineScheduledRun<{ runId: string; text?: string; errorCode?: string }>({
    ...spec,
    async run(context) {
      const runId = `schedule:${spec.name}:${context.job.id}`;
      const question = typeof spec.question === "function" ? spec.question(context) : spec.question;
      const toolContext =
        typeof spec.context === "function"
          ? spec.context(context)
          : (spec.context ?? ({ principal: null } as Context));
      const result = await answer(
        spec.assistant,
        {
          provider: spec.provider,
          ledger: spec.ledger,
          ...(spec.pricing ? { pricing: spec.pricing } : {}),
          signal: context.signal,
        },
        {
          reference: runId,
          question,
          context: toolContext,
          scope: null,
          subject: null,
        },
      );
      if (!result.ok) {
        const failure: ScheduledAssistantFailure = {
          runId,
          code: result.code,
          ...("detail" in result && result.detail !== undefined ? { detail: result.detail } : {}),
        };
        await spec.onFailure?.(failure);
        throw new Error(`scheduled assistant "${spec.name}" failed: ${result.code}`);
      }
      const text = spec.text ? spec.text(result.value) : renderValue(result.value);
      await spec.onResult?.({ runId, text, value: result.value, usage: result.usage });
      return { runId, text };
    },
  });
}
