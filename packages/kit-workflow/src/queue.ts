// Background execution on kit-queue: one job per step of a run. The step is the unit of retry and of fairness between runs; a
// paused run costs no job at all. Build the engine with `autoAdvance: false`, then use `createWorkflowQueue` to start, decide,
// resume and signal: each of them records its event and enqueues the next step.
import {
  defineJob,
  enqueue,
  type JobDefinition,
  type QueueStore,
  type EnqueueResult,
} from "@tropicalhub/kit-queue";
import {
  DecisionAlreadyAnsweredError,
  GateNotOpenError,
  RunAlreadyExistsError,
  WorkflowDeclarationError,
} from "./errors.ts";
import type { ResumeInput, SignalInput, WorkflowEngine } from "./engine.ts";
import type { Decision, WorkflowState } from "./types.ts";

export interface WorkflowQueueOptions {
  engine: WorkflowEngine<any>;
  /** Where the jobs are enqueued (the same store the worker claims from). */
  store: QueueStore;
  /** Default `workflow`: its own claim loop and pool, so slow model calls never delay other jobs. */
  queue?: string;
  /**
   * Attempts of a step job. Default 1: a step may pay for a model call, and a repeated one would be paid twice; a crashed
   * run is brought back with `resume` instead. More is right only for workflows whose steps are all free or idempotent.
   */
  attempts?: number;
  /** Default 10 minutes (a step may hold a long model call). */
  timeoutMs?: number;
}

export interface WorkflowQueue {
  /** Register these in `createWorker({ jobs })`. */
  jobs: readonly JobDefinition<any, any>[];
  stepJob: JobDefinition<StepPayload, void>;
  signalJob: JobDefinition<SignalPayload, void>;
  /**
   * Records the start and enqueues the first step. A repeat throws `RunAlreadyExistsError` (and still enqueues the step if the first
   * caller failed before doing it).
   */
  start(input: { runId: string; input: unknown; version?: string }): Promise<WorkflowState>;
  /** Like `engine.decide` (pass `requestSeq`: `state.pendingGate.seq`), then enqueues the next step. A repeat throws `GateNotOpenError`, healing as `start` does. */
  decide(
    runId: string,
    gate: string,
    decision: Decision,
    options?: { requestSeq?: number },
  ): Promise<WorkflowState>;
  /**
   * Answers the question an agent stage asked (`state.pendingDecision`, named by its `seq`): validated against the typed request,
   * recorded with who answered, then the next step is enqueued. The first answer wins: a repeat throws
   * `DecisionAlreadyAnsweredError` (and still enqueues the step if the first caller died before doing it), a question that is not
   * open `DecisionNotOpenError`.
   */
  answer(runId: string, requestSeq: number, decision: Decision): Promise<WorkflowState>;
  /**
   * On a paused run: records `resumed` and enqueues the step. On a running one: the recovery kick (`kick` with `fresh`), also
   * for the same `heldSignal` answer repeated after the enqueue failed.
   */
  resume(runId: string, input: ResumeInput): Promise<WorkflowState>;
  /**
   * Enqueues the delivery of a signal. Repeats of the same `name` and `key` enqueue nothing new (idempotent); a delivery that had
   * failed for good is tried again.
   */
  deliverSignal(runId: string, signal: SignalInput): Promise<EnqueueResult>;
  /**
   * Enqueues the next step of a running run (null otherwise). Nothing is added while a step of the run is already waiting
   * (`created: false`). `fresh` is the recovery kick, for reconciliation and "resume" of a run that looks stuck: nothing is added
   * while a step waits or runs either.
   */
  kick(runId: string, options?: { fresh?: boolean }): Promise<EnqueueResult | null>;
}

export interface StepPayload {
  runId: string;
}
export interface SignalPayload extends StepPayload {
  name: string;
  key: string;
  payload: unknown;
}

const parseStep = (value: unknown): StepPayload => {
  const record = value as Partial<StepPayload> | null;
  if (typeof record?.runId !== "string" || record.runId === "")
    throw new Error("a workflow step needs a runId");
  return { runId: record.runId };
};
const parseSignal = (value: unknown): SignalPayload => {
  const record = value as Partial<SignalPayload> | null;
  if (
    typeof record?.runId !== "string" ||
    typeof record.name !== "string" ||
    typeof record.key !== "string"
  )
    throw new Error("a workflow signal needs runId, name and key");
  return { runId: record.runId, name: record.name, key: record.key, payload: record.payload };
};

export function createWorkflowQueue(options: WorkflowQueueOptions): WorkflowQueue {
  const { engine, store } = options;
  if (engine.autoAdvance)
    throw new WorkflowDeclarationError(
      "createWorkflowQueue: the engine runs steps inside the call (autoAdvance is on). Create it with autoAdvance: false so the queue owns the steps.",
    );
  const key = engine.workflow.key;
  const queue = options.queue ?? "workflow";
  const attempts = options.attempts ?? 1;
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;

  const kick = async (
    runId: string,
    kickOptions: { fresh?: boolean } = {},
  ): Promise<EnqueueResult | null> => {
    const { state } = await engine.getView(runId);
    if (state.status !== "running") return null;
    // While a job holds its lease no other step of the run starts; one waiting job covers every change made before it starts.
    return enqueue(
      store,
      stepJob,
      { runId },
      {
        concurrencyKey: `${stepJob.kind}:${runId}`,
        dedupe: kickOptions.fresh ? "active" : "queued",
      },
    );
  };

  const stepJob: JobDefinition<StepPayload, void> = defineJob({
    kind: `workflow.${key}.step`,
    queue,
    attempts,
    timeoutMs,
    schema: parseStep,
    handler: async ({ payload }) => {
      await engine.step(payload.runId);
      await kick(payload.runId);
    },
  });
  const signalJob: JobDefinition<SignalPayload, void> = defineJob({
    kind: `workflow.${key}.signal`,
    queue,
    attempts: 5, // safe to repeat: the signal is deduplicated by its key
    schema: parseSignal,
    handler: async ({ payload }) => {
      await engine.signal(payload.runId, {
        name: payload.name,
        key: payload.key,
        payload: payload.payload,
      });
      await kick(payload.runId);
    },
  });

  /**
   * After a refused repeat: a call that was written but whose step never reached the queue would leave the run with no job for good.
   * Only while nothing ran since that call, so a repeat never restarts a step that died.
   */
  const heal = async (runId: string, written: "run_started" | "gate_decided"): Promise<void> => {
    const { events } = await engine.getView(runId);
    if (events.at(-1)?.type === written) await kick(runId, { fresh: true });
  };

  const then = async (state: WorkflowState): Promise<WorkflowState> => {
    await kick(state.runId);
    return state;
  };

  return {
    jobs: [stepJob, signalJob],
    stepJob,
    signalJob,
    start: async (input) => {
      try {
        return await then(await engine.start(input));
      } catch (error) {
        if (error instanceof RunAlreadyExistsError) await heal(input.runId, "run_started");
        throw error;
      }
    },
    decide: async (runId, gate, decision, decideOptions) => {
      try {
        return await then(await engine.decide(runId, gate, decision, decideOptions));
      } catch (error) {
        if (error instanceof GateNotOpenError) await heal(runId, "gate_decided");
        throw error;
      }
    },
    answer: async (runId, requestSeq, decision) => {
      try {
        return await then(await engine.answer(runId, decision, { requestSeq }));
      } catch (error) {
        if (error instanceof DecisionAlreadyAnsweredError) await kick(runId); // heals an answer written without its step
        throw error;
      }
    },
    resume: async (runId, input) => {
      const { lastSeq } = (await engine.getView(runId)).state;
      const state = await engine.resume(runId, input);
      // Nothing written: the run was already running, so this is the recovery kick. A resume that wrote queues its step even if
      // the job that paused the run is still finishing.
      await kick(runId, { fresh: state.lastSeq === lastSeq });
      return state;
    },
    deliverSignal: async (runId, signal) => {
      const result = await enqueue(
        store,
        signalJob,
        { runId, ...signal },
        { idempotencyKey: `signal:${runId}:${signal.name}:${signal.key}` },
      );
      // A delivery that ran out of attempts still owns the key: without this the repeat would be dropped and the signal lost.
      if (!result.created) await store.retryDead(result.id);
      return result;
    },
    kick,
  };
}
