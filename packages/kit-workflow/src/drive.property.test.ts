// Property: at most one executor drives a run, however the awaits of two processes interleave. A seeded scheduler holds every
// await (log, queue, model, `perform` and the other calls of the stages) and releases one at a time, while people decide,
// resume, signal, click twice, and processes crash. The same seed always gives the same schedule.
import { AsyncLocalStorage } from "node:async_hooks";
import { describe, expect, test } from "bun:test";
import { createFakeProvider } from "@tropicalhub/kit-ai";
import { createFakeClock, createMemoryQueue, type QueueStore } from "@tropicalhub/kit-queue";
import {
  ActionNotPerformedError,
  actionStage,
  agentStage,
  applyEvent,
  ApprovalRequiredError,
  BudgetStillExceededError,
  ConcurrencyError,
  createMemoryEventStore,
  createWorkflowEngine,
  DecisionNotOpenError,
  defineWorkflow,
  gateStage,
  GateNotOpenError,
  HeldSignalError,
  InvariantError,
  NotResumableError,
  reduceEvents,
  RunNotFoundError,
  type EventStore,
  type WorkflowEngine,
  type WorkflowEvent,
  type WorkflowState,
} from "./index.ts";
import { createWorkflowQueue, type WorkflowQueue } from "./queue.ts";

/**
 * `queue`: two processes, each an API and a worker, over one log and one queue (the supported way to run several processes).
 * `shared-log`: two engines with no queue, where only the guard of the drive protects them.
 */
type Topology = "queue" | "shared-log";

const RUN = "run";
const SCHEDULES = 4000;
const ACTIONS_PER_SCHEDULE = 260;
const PEOPLE_PER_SCHEDULE = 18;
const WORKERS_PER_PROCESS = 2;

/** The oracle's own list of events after which somebody else drives, besides an applied rewind. */
const PASSES_DRIVE = new Set<WorkflowEvent["type"]>([
  "run_started",
  "stage_started",
  "gate_opened",
  "gate_decided",
  "gate_bypassed",
  "decision_requested",
  "decision_answered",
  "budget_exceeded",
  "intervention_requested",
  "resumed",
]);
/** What already happened in the world: written by anyone, whoever drives. */
const FACTS = new Set<WorkflowEvent["type"]>(["model_called", "action_executed"]);
const STAGES = ["open", "draft", "review", "send", "wrap", "done"];

function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Replica {
  name: string;
  isAlive: boolean;
  engine: WorkflowEngine<unknown>;
  queue?: WorkflowQueue;
  busyWorkers: number;
  claimed: Set<string>;
}

interface Operation {
  label: string;
  replica: Replica;
  /** May take the drive with a write that is not a person's own event: a step job, a recovery, `advance`. */
  isTakeover: boolean;
  /** The drive epoch of this operation's last drive-passing write; null while it never held the drive. */
  epoch: number | null;
  isSettled: boolean;
}

interface Parked {
  operation: Operation;
  /** A call to the outside (model, `perform`), not a read or a write of the log or the queue. */
  isCall: boolean;
  /** How likely the scheduler is to release it: 1 for a read of the log, far less for a call that drags. */
  weight: number;
  release(): void;
}

interface ExternalCall {
  kind: string;
  operation: Operation;
  startedAt: number;
  logLength: number;
}

async function runSchedule(topology: Topology, seed: number): Promise<string[]> {
  const random = seededRandom(seed);
  const chance = (probability: number) => random() < probability;
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
  const hasAutoRetry = chance(0.5);
  const violations = new Set<string>();
  const trace: string[] = [];
  const violate = (rule: string) => violations.add(`${rule} | seed ${seed}`);

  let time = 0;
  let tick = 0;
  const now = () => new Date(1_700_000_000_000 + time++);
  const log = createMemoryEventStore({ now });
  const memory = createMemoryQueue({ clock: createFakeClock() });
  const jobIds: string[] = [];
  const context = new AsyncLocalStorage<Operation>();
  const parked: Parked[] = [];
  const operations: Operation[] = [];
  const liveCalls = new Set<ExternalCall>();
  const performs: { key: string; operation: Operation; logLength: number; isDone: boolean }[] = [];

  // The oracle's view of the log, folded as it grows.
  let shadow: WorkflowState | null = null;
  let events: WorkflowEvent[] = [];
  let epoch = 0;
  let lastRewindSeq = 0;
  let lastTakeoverTick = 0;
  /** A superseded executor that runs ahead for a few awaits right after the drive passed on. */
  let waking: { operation: Operation; awaits: number } | undefined;
  let faults = 0;
  let reconciledFaults = 0;

  /** Parks an await: `run` happens when the scheduler releases it, never for a crashed process. */
  function gated<T>(run: () => T | Promise<T>, weight = 1, isCall = false): Promise<T> {
    const operation = context.getStore();
    if (!operation) return Promise.resolve().then(run);
    return new Promise<T>((resolve, reject) => {
      parked.push({
        operation,
        weight,
        isCall,
        release: () => void Promise.resolve().then(run).then(resolve, reject),
      });
    });
  }

  const isRewind = (before: WorkflowState, event: WorkflowEvent, after: WorkflowState) => {
    if (event.type === "stage_failed")
      return before.heldRewind !== null && before.currentStage !== after.currentStage;
    if (event.type !== "signal_received" || after.heldRewind?.seq === event.seq) return false;
    if (before.signalKeys[`${event.name}:${event.key}`] !== undefined) return false;
    if (before.status === "done" || before.status === "discarded") return false;
    const at = STAGES.indexOf(before.currentStage);
    if (event.name === "redraft")
      return at >= STAGES.indexOf("draft") && after.currentStage === "draft";
    if (event.name === "revoke")
      return before.approvals.review !== undefined && after.currentStage === "review";
    return false;
  };

  function observe(written: WorkflowEvent[]): boolean {
    let didPass = false;
    for (const event of written) {
      const before = shadow;
      shadow = applyEvent(workflow, shadow, event);
      events.push(event);
      const rewound = before !== null && isRewind(before, event, shadow);
      if (rewound) lastRewindSeq = event.seq;
      if (PASSES_DRIVE.has(event.type) || rewound) {
        epoch = event.seq;
        didPass = true;
      }
    }
    return didPass;
  }

  const storeFor = (): EventStore => ({
    load: (runId) => gated(() => log.load(runId)),
    listRunIds: () => log.listRunIds(),
    append(runId, expectedLastSeq, payloads) {
      const operation = context.getStore();
      return gated(async () => {
        const epochBefore = epoch;
        const written = await log.append(runId, expectedLastSeq, payloads);
        const didPass = observe(written);
        trace.push(`${operation?.label}: ${written.map((event) => event.type).join("+")}`);
        if (operation) {
          const outcomes = written.filter(
            (event) =>
              !FACTS.has(event.type) &&
              event.type !== "signal_received" &&
              event.type !== "run_started",
          );
          const isOwnAct = written.some((event) =>
            ["gate_decided", "resumed", "decision_answered", "run_started"].includes(event.type),
          );
          const mayTake = operation.epoch === null && (operation.isTakeover || isOwnAct);
          if (outcomes.length > 0 && !mayTake && operation.epoch !== epochBefore)
            violate(
              `superseded executor (${operation.label}) wrote ${outcomes.map((event) => event.type).join("+")}`,
            );
          if (operation.isTakeover && operation.epoch === null && didPass)
            lastTakeoverTick = ++tick;
          if (didPass) operation.epoch = epoch;
        }
        // A slow call answering just as somebody else takes over is where two drivers are born: provoke it.
        const stale = didPass
          ? parked.find((entry) => entry.isCall && entry.operation.epoch !== epoch)
          : undefined;
        if (stale && chance(0.5)) waking = { operation: stale.operation, awaits: pick([1, 4, 8]) };
        return written;
      });
    },
  });

  /** A call to the outside (the model, `perform`, `precheck`...): parked until released, checked when it starts. */
  function external<T>(kind: string, result: () => T, key?: string): Promise<T> {
    const operation = context.getStore() as Operation;
    const call = { kind, operation, startedAt: ++tick, logLength: events.length };
    trace.push(`${operation.label}: ${kind} starts`);
    if (operation.epoch !== epoch)
      violate(`superseded executor (${operation.label}) called ${kind}`);
    const isPaid = kind === "perform" || kind === "model";
    if (isPaid) {
      for (const other of liveCalls) {
        const isAfterTakeover =
          lastTakeoverTick > other.startedAt || lastRewindSeq > other.logLength;
        if (topology === "queue" || !isAfterTakeover)
          violate(
            `two calls in flight: ${other.kind} (${other.operation.label}) and ${kind} (${operation.label})`,
          );
      }
      liveCalls.add(call);
    }
    let performed: (typeof performs)[number] | undefined;
    if (key !== undefined) {
      if (events.some((event) => event.type === "action_executed" && event.idempotencyKey === key))
        violate(`performed again with a logged result (${operation.label})`);
      for (const earlier of performs.filter((entry) => entry.key === key)) {
        if (topology === "queue" && earlier.isDone && earlier.operation.replica.isAlive)
          violate(`performed twice with one key (${operation.label})`);
        if (
          !hasAutoRetry &&
          !events.slice(earlier.logLength).some((event) => event.type === "resumed")
        )
          violate(`repeated without a resume, autoRetry off (${operation.label})`);
      }
      performed = { key, operation, logLength: events.length, isDone: false };
      performs.push(performed);
    }
    return gated(
      () => {
        liveCalls.delete(call);
        const value = result();
        if (performed) performed.isDone = true;
        return value;
      },
      isPaid ? pick([1, 0.2, 0.01]) : 1,
      isPaid,
    );
  }

  const passThrough = (value: unknown) => value;
  const workflow = defineWorkflow({
    key: "drive",
    policy: { maxStageAttempts: 2 },
    stages: [
      gateStage({ name: "open", decisions: { approve: { to: "continue" } } }),
      agentStage({
        name: "draft",
        system: "Draft.",
        input: { schema: passThrough, build: () => external("build", () => ({})) },
        output: { schema: passThrough },
        enrich: (output) => external("enrich", () => ({ output })),
        tools: [
          {
            name: "create_note",
            description: "Creates a note.",
            inputSchema: { type: "object" },
            outputSchema: { type: "object" },
            access: "public",
            execute: () => external("tool", () => ({})),
          },
        ],
      }),
      gateStage({
        name: "review",
        decisions: { approve: { to: "continue" }, reject: { goto: "draft" } },
      }),
      actionStage({
        name: "send",
        requires: "review",
        autoRetry: hasAutoRetry,
        precheck: () =>
          external("precheck", () => {
            if (chance(0.08)) throw new Error("lookup failed");
            return chance(0.08) ? [{ rule: "refused", detail: "Not now." }] : [];
          }),
        perform: ({ idempotencyKey }) =>
          external(
            "perform",
            () => {
              if (chance(0.45)) throw new Error("no answer");
              if (chance(0.15)) throw new ActionNotPerformedError("refused");
              return { action: "send", result: {} };
            },
            idempotencyKey,
          ),
      }),
      agentStage({
        name: "wrap",
        system: "Wrap up.",
        input: { schema: passThrough, build: () => ({}) },
        output: { schema: passThrough },
      }),
    ],
    signals: {
      note: { payload: passThrough, rules: [{ effects: [{ attach: true }] }] },
      redraft: {
        payload: passThrough,
        rules: [{ effects: [{ attach: true }, { reopen: "draft" }] }],
      },
      revoke: { payload: passThrough, rules: [{ effects: [{ invalidate: "review" }] }] },
    },
  });

  let replicas = 0;
  function createReplica(): Replica {
    const name = `p${++replicas}`;
    const fake = createFakeProvider({ respond: () => (chance(0.1) ? "not json" : {}) });
    const engine = createWorkflowEngine({
      workflow,
      store: storeFor(),
      provider: {
        defaultModel: fake.defaultModel,
        complete: async (request, options) => {
          const answer = await external("model", () => fake.complete(request, options));
          // Now and then the model asks for the tool before it answers.
          const hasRun = request.messages.some((message) => message.role === "tool");
          return request.tools && !hasRun && chance(0.3)
            ? { ...answer, toolCalls: [{ id: "note", name: "create_note", input: {} }] }
            : answer;
        },
      },
      // Under a shared log, one of the two processes may only record, like an API beside a driver.
      autoAdvance: topology === "shared-log" && (replicas === 1 || chance(0.6)),
      now,
    });
    const created: Replica = { name, isAlive: true, engine, busyWorkers: 0, claimed: new Set() };
    if (topology === "queue") {
      const queueStore: QueueStore = {
        ...memory.store,
        enqueue: (job) =>
          gated(async () => {
            if (chance(0.03)) {
              faults++;
              throw new Error("queue unavailable");
            }
            const result = await memory.store.enqueue(job);
            if (result.created) jobIds.push(result.id);
            return result;
          }),
      };
      created.queue = createWorkflowQueue({ engine, store: queueStore });
    }
    return created;
  }

  const fleet = [createReplica(), createReplica()];

  const isExpected = (error: unknown) =>
    [
      GateNotOpenError,
      HeldSignalError,
      NotResumableError,
      RunNotFoundError,
      DecisionNotOpenError,
      BudgetStillExceededError,
      ConcurrencyError,
    ].some((kind) => error instanceof kind) || (error as Error).message === "queue unavailable";

  /** Starts an operation: it runs until its first await, then moves only when the scheduler says so. */
  function begin(
    label: string,
    replica: Replica,
    task: () => Promise<unknown>,
    isTakeover = false,
  ): Operation {
    const operation: Operation = {
      label: `${label}@${replica.name}`,
      replica,
      isTakeover,
      epoch: null,
      isSettled: false,
    };
    operations.push(operation);
    trace.push(`${operation.label} asked`);
    void context.run(operation, async () => {
      try {
        const result = await task();
        const state = (
          result && typeof result === "object" && "state" in result ? result.state : result
        ) as WorkflowState | undefined;
        if (state?.lastSeq !== undefined) {
          const replayed = reduceEvents(workflow, events.slice(0, state.lastSeq));
          if (JSON.stringify(replayed) !== JSON.stringify(state))
            violate(`the returned state is not what the log replays to (${operation.label})`);
        }
      } catch (error) {
        if (!isExpected(error))
          violate(`unexpected error (${operation.label}): ${(error as Error).message}`);
      } finally {
        operation.isSettled = true;
      }
    });
    return operation;
  }

  // ---- what people, webhooks and workers do ----

  type Call = (replica: Replica) => void;
  const history: Call[] = [];
  /** Calls that will be made again: a double click, a client that retries. */
  const again: Call[] = [];
  const screens: WorkflowState[] = [];
  const api = (replica: Replica) => replica.queue ?? replica.engine;
  let keys = 0;

  function deliver(name: string, key: string): Call {
    const signal = { name, key, payload: {} };
    return (replica) => {
      const { queue, engine } = replica;
      if (!queue) return void begin(`signal:${name}`, replica, () => engine.signal(RUN, signal));
      if (chance(0.6))
        return void begin(`deliver:${name}`, replica, () => queue.deliverSignal(RUN, signal));
      // The other documented way: record in the call, read the answer, then kick.
      begin(`signal:${name}`, replica, async () => {
        const recorded = await engine.signal(RUN, signal);
        await queue.kick(RUN);
        return recorded;
      });
    };
  }

  /** The interesting moment for a webhook: an action is on its way out. */
  const isPerforming = () => [...liveCalls].some((call) => call.kind === "perform");

  function humanAction(): Call | null {
    if (shadow === null) return null;
    screens.push(shadow);
    // Now and then somebody acts on a screen that is out of date.
    const screen = chance(0.85) ? shadow : pick(screens);
    if (again.length > 0 && chance(0.7)) return again.shift() as Call;
    if (history.length > 0 && chance(0.15)) return pick(history);
    let call: Call | null = null;
    let isDoubleClicked = chance(0.35);
    if (chance(isPerforming() && !screen.heldRewind ? 0.75 : 0.15)) {
      const key = chance(0.8) ? `k${++keys}` : "k1";
      call = deliver(pick(["redraft", "revoke", "note"]), key);
    } else if (screen.status === "waiting_gate" && screen.pendingGate) {
      const { gate, seq } = screen.pendingGate;
      const decision = {
        decision: gate === "review" && chance(0.15) ? "reject" : "approve",
        decidedBy: pick(["ana", "bia"]),
      };
      call = (replica) =>
        void begin(`decide:${gate}`, replica, () =>
          api(replica).decide(RUN, gate, decision, { requestSeq: seq }),
        );
    } else if (screen.status === "needs_intervention") {
      const held = screen.heldRewind;
      // Whoever is asked about a held signal checks outside first, then often clicks more than once.
      if (held) isDoubleClicked = chance(0.7);
      const input = {
        by: "ops",
        ...(held
          ? { heldSignal: { choice: pick(["apply", "dismiss"] as const), seq: held.seq } }
          : {}),
      };
      call = (replica) =>
        void begin(
          held ? `resume:${input.heldSignal?.choice}` : "resume",
          replica,
          () => api(replica).resume(RUN, input),
          // A plain resume of a run that is already running is the recovery of the caller: it takes the drive.
          !held,
        );
    } else if (screen.status === "running" && chance(screen.heldRewind ? 0.8 : 0.3)) {
      if (topology === "queue") {
        call = (replica) =>
          void begin("recover", replica, () => api(replica).resume(RUN, { by: "ops" }), true);
      } else if (chance(0.5)) {
        call = (replica) =>
          void begin("recover", replica, () => replica.engine.resume(RUN, { by: "ops" }), true);
      } else if (screen.currentStage === "send" && chance(0.3)) {
        call = (replica) =>
          void begin(
            "execute-action",
            replica,
            // The run may have left the stage by the time the call gets to it: then it refuses to run.
            () =>
              replica.engine.executeAction(RUN, "send").catch((error: unknown) => {
                if (error instanceof InvariantError || error instanceof ApprovalRequiredError)
                  return null;
                throw error;
              }),
            true,
          );
      } else {
        call = (replica) => void begin("step", replica, () => replica.engine.step(RUN), true);
      }
    }
    if (call) {
      history.push(call);
      if (isDoubleClicked) again.push(call);
    }
    return call;
  }

  function work(replica: Replica): void {
    const { queue } = replica;
    if (!queue) return;
    replica.busyWorkers++;
    let operation: Operation | undefined;
    operation = begin(
      "job",
      replica,
      async () => {
        const [job] = await gated(async () => {
          const claimed = await memory.store.claim({
            queue: "workflow",
            workerId: replica.name,
            kinds: [queue.stepJob.kind, queue.signalJob.kind],
            limit: 1,
          });
          for (const row of claimed) replica.claimed.add(row.id);
          return claimed;
        });
        if (!job) return void replica.busyWorkers--;
        const isStep = job.kind === queue.stepJob.kind;
        const own = operation as Operation;
        own.label = `${isStep ? "step-job" : "signal-job"}@${replica.name}`;
        own.isTakeover = isStep;
        const definition = isStep ? queue.stepJob : queue.signalJob;
        let isFailed = false;
        try {
          await definition.run({ payload: job.payload } as never);
        } catch (error) {
          isFailed = true;
          faults++;
          if (!isExpected(error)) throw error;
        }
        await gated(() => {
          replica.claimed.delete(job.id);
          if (!isFailed)
            return memory.store.complete(job.id, replica.name, { clearPayload: false });
          // A reconciliation that looked before this write saw a job still running: only a later one can put the run back.
          faults++;
          return memory.store.fail(job.id, replica.name, "failed", { clearPayload: false });
        });
        replica.busyWorkers--;
      },
      false,
    );
  }

  async function crash(index: number): Promise<void> {
    const dead = fleet[index] as Replica;
    dead.isAlive = false;
    faults++;
    trace.push(`${dead.name} CRASHES`);
    for (let at = parked.length - 1; at >= 0; at--)
      if (parked[at]?.operation.replica === dead) parked.splice(at, 1);
    for (const call of liveCalls) if (call.operation.replica === dead) liveCalls.delete(call);
    for (const operation of operations) if (operation.replica === dead) operation.isSettled = true;
    // The lease of a dead worker expires: the queue runs the job again or gives it up, depending on its attempts.
    for (const id of dead.claimed)
      if (chance(0.5)) await memory.store.release(id, dead.name);
      else await memory.store.fail(id, dead.name, "lease expired", { clearPayload: false });
    fleet[index] = createReplica();
  }

  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const releaseOne = () => {
    let roll = random() * parked.reduce((total, entry) => total + entry.weight, 0);
    let at = parked.findIndex((entry) => (roll -= entry.weight) < 0);
    const ahead = parked.findIndex((entry) => entry.operation === waking?.operation);
    if (waking && ahead >= 0 && waking.awaits-- > 0) at = ahead;
    else waking = undefined;
    const [next] = parked.splice(Math.max(at, 0), 1);
    next?.release();
  };
  async function pendingJobs(): Promise<number> {
    let count = 0;
    for (const id of jobIds) {
      const job = await memory.store.inspect(id);
      if (job?.status === "queued" || job?.status === "running") count++;
    }
    return count;
  }
  /** With a queue, a running run always has a job, unless a crash or a failed enqueue is still to be reconciled. */
  async function checkQueued(): Promise<void> {
    if (topology !== "queue" || faults > reconciledFaults) return;
    if (parked.length > 0 || operations.some((operation) => !operation.isSettled)) return;
    if (shadow?.status === "running" && (await pendingJobs()) === 0)
      violate("a running run has no job");
  }
  function reconcile(replica: Replica): void {
    const { queue } = replica;
    if (!queue) return;
    const seen = faults;
    begin("reconcile", replica, async () => {
      await queue.kick(RUN, { fresh: true });
      reconciledFaults = seen;
    });
  }

  const starter = fleet[0] as Replica;
  begin("start", starter, () => api(starter).start({ runId: RUN, input: {} }));
  await flush();

  let people = 0;
  let crashes = 0;
  for (let action = 0; action < ACTIONS_PER_SCHEDULE; action++) {
    const replica = pick(fleet);
    const roll = random();
    const hasJobWaiting = parked.length === 0 && (await pendingJobs()) > 0;
    if (roll < 0.012 && crashes < 2) {
      crashes++;
      await crash(fleet.indexOf(replica));
    } else if (
      people < PEOPLE_PER_SCHEDULE &&
      (roll < (isPerforming() ? 0.3 : 0.08) || (parked.length === 0 && !hasJobWaiting))
    ) {
      const call = humanAction();
      if (call) {
        people++;
        call(replica);
      }
    } else if (
      (roll < 0.4 || hasJobWaiting) &&
      topology === "queue" &&
      replica.busyWorkers < WORKERS_PER_PROCESS
    ) {
      work(replica);
    } else if (roll < 0.41 && topology === "queue") {
      reconcile(replica);
    } else if (parked.length > 0) releaseOne();
    await flush();
    await checkQueued();
  }

  // Let everything in flight finish, then, with a queue, reconcile and drain it.
  for (let round = 0; round < 2000; round++) {
    if (parked.length > 0) releaseOne();
    else if (topology === "queue" && faults > reconciledFaults) reconcile(fleet[0] as Replica);
    else if (
      topology === "queue" &&
      (await pendingJobs()) > 0 &&
      (fleet[0] as Replica).busyWorkers === 0
    )
      work(fleet[0] as Replica);
    else break;
    await flush();
    await checkQueued();
  }

  const stuck = operations.filter((operation) => !operation.isSettled);
  if (stuck.length > 0 || parked.length > 0)
    violate(`operations never settled: ${stuck.map((operation) => operation.label).join(", ")}`);
  const folded = events.reduce<WorkflowState | null>(
    (state, event) => applyEvent(workflow, state, event),
    null,
  );
  if (JSON.stringify(folded) !== JSON.stringify(reduceEvents(workflow, events)))
    violate("replaying the log does not give the folded state");

  if (violations.size > 0 && process.env.DRIVE_TRACE === String(seed))
    console.log(trace.join("\n"));
  return [...violations];
}

/** The broken rules of every schedule, one line per rule with how often it broke and the first seed that shows it. */
async function explore(topology: Topology): Promise<string[]> {
  const broken = new Map<string, { count: number; seed: string }>();
  for (let seed = 1; seed <= SCHEDULES; seed++)
    for (const violation of await runSchedule(topology, seed)) {
      const [detail, at] = violation.split(" | seed ") as [string, string];
      const rule = detail.replace(/@p\d+/g, "");
      const entry = broken.get(rule) ?? { count: 0, seed: at };
      broken.set(rule, { ...entry, count: entry.count + 1 });
    }
  return [...broken].map(([rule, { count, seed }]) => `${rule} (x${count}, seed ${seed})`);
}

describe("one driver per run, under any interleaving of two processes", () => {
  test("with a queue: one call in flight, no action done twice, no running run without a job", async () => {
    expect(await explore("queue")).toEqual([]);
  }, 120_000);

  test("sharing only the log: a superseded executor records what happened and nothing else", async () => {
    expect(await explore("shared-log")).toEqual([]);
  }, 120_000);
});
