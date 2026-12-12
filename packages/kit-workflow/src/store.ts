import { ConcurrencyError } from "./errors.ts";
import { applyEvent } from "./reducer.ts";
import type { EventPayload, Workflow, WorkflowEvent, WorkflowState } from "./types.ts";

/**
 * The append-only log, one per run. Implementations: `createMemoryEventStore` (tests, development) and
 * `createPostgresEventStore` (`@tropicalhub/kit-workflow/postgres`). `runEventStoreConformance` checks any other one.
 */
export interface EventStore {
  /** The run's events in `seq` order, as copies (changing them never changes the log). Empty for an unknown run. */
  load(runId: string): Promise<WorkflowEvent[]>;
  /**
   * Appends the events atomically after `expectedLastSeq` (0 for a new run). When the log's last `seq` is not exactly that,
   * nothing is written and `ConcurrencyError` is thrown: two writers can never both win, and no gap can open.
   */
  append(
    runId: string,
    expectedLastSeq: number,
    payloads: readonly EventPayload[],
  ): Promise<WorkflowEvent[]>;
  listRunIds(): Promise<string[]>;
}

/** An in-process store: same rules as the Postgres one, single process only. */
export function createMemoryEventStore(options: { now?: () => Date } = {}): EventStore {
  const logs = new Map<string, WorkflowEvent[]>();
  const now = options.now ?? (() => new Date());
  return {
    async load(runId) {
      return structuredClone(logs.get(runId) ?? []);
    },
    async append(runId, expectedLastSeq, payloads) {
      const current = logs.get(runId) ?? [];
      if (current.length !== expectedLastSeq) throw new ConcurrencyError(runId);
      if (payloads.length === 0) return [];
      const at = now().toISOString();
      const created = payloads.map((payload, index): WorkflowEvent => ({
        ...structuredClone(payload),
        runId,
        seq: expectedLastSeq + index + 1,
        at,
      }));
      // Appended in place: copying the whole log on every append made N appends cost O(N^2). `load` returns copies, so nothing outside sees the array.
      logs.set(runId, current);
      current.push(...created);
      return structuredClone(created);
    },
    async listRunIds() {
      return [...logs.keys()];
    },
  };
}

/**
 * The only way the engine writes. The candidate events are replayed through the reducer first, so a sequence that breaks the
 * state machine is never persisted. Returns the state after the new events.
 */
export async function appendValidated<Input>(
  workflow: Workflow<Input>,
  store: EventStore,
  runId: string,
  payloads: readonly EventPayload[],
  previous: WorkflowState<Input> | null,
  now: () => Date = () => new Date(),
): Promise<{ state: WorkflowState<Input>; events: WorkflowEvent[] }> {
  let state = previous;
  const startSeq = previous?.lastSeq ?? 0;
  const at = now().toISOString();
  payloads.forEach((payload, index) => {
    state = applyEvent(workflow, state, { ...payload, runId, seq: startSeq + index + 1, at });
  });
  if (!state) throw new Error("appendValidated needs at least one event");
  const events = await store.append(runId, startSeq, payloads);
  return { state, events };
}
