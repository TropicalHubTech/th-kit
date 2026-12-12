// `bun run bench:workflow`: kit-workflow against a throwaway Postgres container. Measures the event store (append rate with and
// without contention), the reducer (rebuilding state from 100, 1,000 and 10,000 events), the engine's own cost per step with a
// fake provider, memory per paused run, the wake-up latency of the queue adapter (LISTEN/NOTIFY), resuming a run after a worker
// died (lease expiry) two simultaneous decisions on one gate and
// two simultaneous answers to one agent question through the queue. Median of REPEATS runs. Merges the `workflow` section into
// docs/bench-latest.json. The container is always removed.
import { heapStats } from "bun:jsc";
import {
  createPostgresDriver,
  createPostgresStore,
  fromBunSql as queueSql,
} from "../../packages/kit-queue/src/postgres.ts";
import { createWorker } from "../../packages/kit-queue/src/index.ts";
import {
  applyEvent,
  ConcurrencyError,
  createMemoryEventStore,
  createWorkflowEngine,
  reduceEvents,
  type EventStore,
  type WorkflowEvent,
} from "../../packages/kit-workflow/src/index.ts";
import {
  createPostgresEventStore,
  fromBunSql,
  migrateWorkflowEvents,
} from "../../packages/kit-workflow/src/postgres.ts";
import { createWorkflowQueue } from "../../packages/kit-workflow/src/queue.ts";
import {
  agentsWorkflow,
  checksWorkflow,
  fakeProvider,
  gateWorkflow,
  questionProvider,
  questionWorkflow,
  signalsWorkflow,
} from "./workflow-fixture.ts";
import {
  describeMachine,
  medianTree,
  mergeBenchResults,
  median,
  quantile,
  REPEATS,
  root,
  round,
  startPostgres,
  qualityLog,
  cleanRun,
} from "./lib.ts";

const database = await startPostgres();
const children: Array<ReturnType<typeof Bun.spawn>> = [];

const uniqueRun = (label: string) => `${label}-${crypto.randomUUID()}`;
const payload = (n: number) => ({
  type: "signal_received" as const,
  name: "note",
  key: `k${n}`,
  payload: { text: "a short customer message of typical size", n },
});

// ---- (a) event store: append rate ----

async function appendRates(store: EventStore, scale: number) {
  const sequentialTotal = 2_000 * scale;
  let run = uniqueRun("seq");
  let started = performance.now();
  for (let seq = 0; seq < sequentialTotal; seq++) await store.append(run, seq, [payload(seq)]);
  const sequential = sequentialTotal / ((performance.now() - started) / 1000);

  run = uniqueRun("batch");
  const batches = 400 * scale;
  started = performance.now();
  for (let batch = 0; batch < batches; batch++)
    await store.append(
      run,
      batch * 10,
      Array.from({ length: 10 }, (_, index) => payload(batch * 10 + index)),
    );
  const batched = (batches * 10) / ((performance.now() - started) / 1000);

  // 16 writers, each on its own run: no two ever touch the same log, so optimistic concurrency never fires.
  const perWriter = 250 * scale;
  started = performance.now();
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      const own = uniqueRun("par");
      for (let seq = 0; seq < perWriter; seq++) await store.append(own, seq, [payload(seq)]);
    }),
  );
  const parallel = (16 * perWriter) / ((performance.now() - started) / 1000);

  // 16 writers on ONE run: each append names the tail it saw; the losers reload the tail and try again.
  const shared = uniqueRun("hot");
  const target = 500;
  let committed = 0;
  let conflicts = 0;
  started = performance.now();
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      let known = 0;
      while (committed < target) {
        try {
          await store.append(shared, known, [payload(known)]);
          known += 1;
          committed += 1;
        } catch (error) {
          if (!(error instanceof ConcurrencyError)) throw error;
          conflicts += 1;
          known = (await store.load(shared)).length;
        }
      }
    }),
  );
  const contendedSeconds = (performance.now() - started) / 1000;
  const finalLength = (await store.load(shared)).length;
  if (finalLength !== committed)
    throw new Error(`log has ${finalLength} events, ${committed} were committed`);
  return {
    sequentialEventsPerSecond: Math.round(sequential),
    batch10EventsPerSecond: Math.round(batched),
    parallel16EventsPerSecond: Math.round(parallel),
    contended16EventsPerSecond: Math.round(committed / contendedSeconds),
    contended16ConflictsPerEvent: round(conflicts / committed, 2),
  };
}

// ---- (b) reducer ----

function buildLog(shape: "owner" | "signals", length: number): WorkflowEvent[] {
  const events: WorkflowEvent[] = [
    {
      type: "run_started",
      workflow: "signals_bench",
      input: { topic: "t" },
      runId: "r",
      seq: 1,
      at: "2026-01-01T00:00:00.000Z",
    },
  ];
  for (let seq = 2; seq <= length; seq++)
    events.push(
      shape === "owner"
        ? {
            type: "owner_changed",
            from: seq % 2 === 0 ? null : "ops",
            to: seq % 2 === 0 ? "ops" : null,
            by: "bench",
            runId: "r",
            seq,
            at: "2026-01-01T00:00:00.000Z",
          }
        : { ...payload(seq), runId: "r", seq, at: "2026-01-01T00:00:00.000Z" },
    );
  return events;
}

function reducerTimes() {
  const workflow = signalsWorkflow("signals_bench");
  const result: Record<string, Record<string, { ms: number; microsPerEvent: number }>> = {};
  for (const shape of ["owner", "signals"] as const) {
    result[shape] = {};
    for (const length of [100, 1_000, 10_000]) {
      const log = buildLog(shape, length);
      reduceEvents(workflow, log); // warm up, and prove the log is valid
      const runs = length >= 10_000 ? 5 : 20;
      const started = performance.now();
      for (let run = 0; run < runs; run++) reduceEvents(workflow, log);
      const ms = (performance.now() - started) / runs;
      (result[shape] as Record<string, unknown>)[`e${length}`] = {
        ms: round(ms, 3),
        microsPerEvent: round((ms * 1000) / length, 3),
      };
    }
  }
  // Reference point: one event applied to an existing state (what a store hit costs the reducer when the state is already known).
  const log = buildLog("owner", 200);
  const state = reduceEvents(workflow, log.slice(0, 199));
  const last = log[199] as WorkflowEvent;
  const iterations = 500_000;
  const started = performance.now();
  for (let index = 0; index < iterations; index++) applyEvent(workflow, state, last);
  return {
    ...result,
    applyOneEventMicros: round(((performance.now() - started) * 1000) / iterations, 3),
  };
}

// ---- (c) engine overhead per step (fake provider) ----

async function runMany(
  engine: ReturnType<typeof createWorkflowEngine>,
  count: number,
  label: string,
) {
  const started = performance.now();
  for (let index = 0; index < count; index++)
    await engine.start({ runId: uniqueRun(label), input: { topic: "t" } });
  return ((performance.now() - started) * 1000) / count; // microseconds per complete run
}

async function engineOverhead(db: ReturnType<typeof fromBunSql>) {
  const checks = checksWorkflow("checks_bench", 10);
  const agents = agentsWorkflow("agents_bench", 10);
  const make = (workflow: typeof checks, store: EventStore) =>
    createWorkflowEngine({ workflow, store, provider: fakeProvider() });
  const memoryChecks = make(checks, createMemoryEventStore());
  const memoryAgents = make(agents, createMemoryEventStore());
  await runMany(memoryChecks, 300, "warm-c");
  await runMany(memoryAgents, 300, "warm-a");
  const checksRunMicros = await runMany(memoryChecks, 3_000, "c");
  const agentsRunMicros = await runMany(memoryAgents, 3_000, "a");
  const pgChecks = make(checks, createPostgresEventStore(db));
  const pgAgents = make(agents, createPostgresEventStore(db));
  await runMany(pgChecks, 20, "warm-pc");
  const pgChecksRunMicros = await runMany(pgChecks, 300, "pc");
  const pgAgentsRunMicros = await runMany(pgAgents, 300, "pa");
  const sample = await memoryChecks.getView(uniqueRun("none")).catch(() => null);
  void sample;
  const probe = uniqueRun("events");
  await memoryChecks.start({ runId: probe, input: { topic: "t" } });
  const eventsPerChecksRun = (await memoryChecks.getView(probe)).events.length;
  const agentProbe = uniqueRun("events");
  await memoryAgents.start({ runId: agentProbe, input: { topic: "t" } });
  const eventsPerAgentsRun = (await memoryAgents.getView(agentProbe)).events.length;
  return {
    stages: 10,
    eventsPerChecksRun,
    eventsPerAgentsRun,
    memory: {
      checksRunMicros: round(checksRunMicros, 1),
      checksStepMicros: round(checksRunMicros / 10, 2),
      agentsRunMicros: round(agentsRunMicros, 1),
      agentsStepMicros: round(agentsRunMicros / 10, 2),
    },
    postgres: {
      checksRunMs: round(pgChecksRunMicros / 1000, 2),
      checksStepMs: round(pgChecksRunMicros / 10_000, 3),
      agentsRunMs: round(pgAgentsRunMicros / 1000, 2),
      agentsStepMs: round(pgAgentsRunMicros / 10_000, 3),
      runsPerSecondChecks: Math.round(1_000_000 / pgChecksRunMicros),
    },
  };
}

// ---- memory per paused run ----

async function memoryPerRun() {
  const settle = async () => {
    for (let pass = 0; pass < 4; pass++) {
      Bun.gc(true);
      await Bun.sleep(50);
    }
  };
  const engine = createWorkflowEngine({
    workflow: gateWorkflow("memory_bench"),
    store: createMemoryEventStore(),
    provider: fakeProvider(),
  });
  const runs = 20_000;
  await settle();
  const before = heapStats().heapSize;
  for (let index = 0; index < runs; index++)
    await engine.start({ runId: `m-${index}`, input: { topic: "a topic of typical length" } });
  await settle();
  const after = heapStats().heapSize;
  const events = (await engine.getView("m-0")).events.length;
  return {
    pausedRuns: runs,
    eventsPerRun: events,
    bytesPerPausedRun: Math.round((after - before) / runs),
  };
}

// ---- (d) wake-up latency and per-step hop through the queue adapter ----

async function wakeLatency(sql: Bun.SQL) {
  await sql.unsafe(await Bun.file(`${root}packages/kit-queue/sql/queue.sql`).text());
  await sql.unsafe("TRUNCATE jobs RESTART IDENTITY");
  const workflow = checksWorkflow("wake_bench", 10);
  const engine = createWorkflowEngine({
    workflow,
    store: createPostgresEventStore(fromBunSql(sql)),
    provider: fakeProvider(),
    autoAdvance: false,
  });
  const startedAt = new Map<string, number>();
  const firstStepAt = new Map<string, number>();
  const doneAt = new Map<string, number>();
  // The queue calls `engine.step` as the first thing a step job does: the first call per run is the moment the step started.
  const watched = {
    ...engine,
    step: (runId: string) => {
      if (!firstStepAt.has(runId)) firstStepAt.set(runId, performance.now());
      return engine.step(runId);
    },
  };
  const queue = createWorkflowQueue({
    engine: watched,
    store: createPostgresStore(queueSql(sql)),
    attempts: 2,
  });
  engine.subscribe((event) => {
    if (event.type === "stage_completed" && event.stage === "step_10")
      doneAt.set(event.runId, performance.now());
  });
  const worker = createWorker({
    driver: createPostgresDriver({ url: database.url }),
    // pollMs far above the run: only LISTEN/NOTIFY can wake the worker in time, so a missed wake-up would show as seconds.
    timing: { pollMs: 60_000, sweepMs: 60_000, shutdownGraceMs: 2_000 },
    jobs: queue.jobs,
    queues: { workflow: 8 },
  });
  await worker.start();
  await Bun.sleep(300);
  const total = 320;
  const rate = 40; // runs per second, arriving one at a time
  const begin = performance.now();
  for (let index = 0; index < total; index++) {
    const wait = begin + (index * 1000) / rate - performance.now();
    if (wait > 0) await Bun.sleep(wait);
    const runId = uniqueRun("wake");
    startedAt.set(runId, performance.now());
    await queue.start({ runId, input: { topic: "t" } });
  }
  const deadline = Date.now() + 30_000;
  while (doneAt.size < total && Date.now() < deadline) await Bun.sleep(50);
  await worker.stop(2_000);
  if (doneAt.size !== total) throw new Error(`wake run lost runs: ${doneAt.size}/${total}`);
  const wake = [...startedAt].map(([runId, at]) => (firstStepAt.get(runId) as number) - at);
  const complete = [...startedAt].map(([runId, at]) => (doneAt.get(runId) as number) - at);
  return {
    runsPerSecondArriving: rate,
    samples: total,
    wakeP50Ms: round(quantile(wake, 0.5), 1),
    wakeP99Ms: round(quantile(wake, 0.99), 1),
    tenStepRunP50Ms: round(quantile(complete, 0.5), 1),
    tenStepRunP99Ms: round(quantile(complete, 0.99), 1),
    msPerStepHop: round(quantile(complete, 0.5) / 10, 2),
  };
}

// ---- (e) resume after a worker died ----

async function resumeAfterKill(sql: Bun.SQL, rounds: number) {
  const timing = { leaseMs: 2_000, heartbeatMs: 500, sweepMs: 500 };
  await sql.unsafe(await Bun.file(`${root}packages/kit-queue/sql/queue.sql`).text());
  await sql.unsafe("TRUNCATE jobs RESTART IDENTITY");
  const workflow = checksWorkflow("resume_bench", 3);
  const engine = createWorkflowEngine({
    workflow,
    store: createPostgresEventStore(fromBunSql(sql)),
    provider: fakeProvider(),
    autoAdvance: false,
  });
  const queue = createWorkflowQueue({
    engine,
    store: createPostgresStore(queueSql(sql)),
    attempts: 2,
  });
  const spawnWorker = async (hang: boolean, startOnSignal = false) => {
    const child = Bun.spawn(["bun", `${root}scripts/bench/workflow-worker.ts`], {
      env: {
        ...Bun.env,
        DATABASE_URL: database.url,
        HANG: hang ? "1" : "0",
        START_ON_SIGNAL: startOnSignal ? "1" : "0",
        LEASE_MS: String(timing.leaseMs),
        HEARTBEAT_MS: String(timing.heartbeatMs),
        SWEEP_MS: String(timing.sweepMs),
      },
      stdout: "pipe",
      stderr: "inherit",
    });
    children.push(child);
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
    if (startOnSignal) {
      await Bun.sleep(1_000); // booted, waiting for the signal
      return child;
    }
    let text = "";
    while (!text.includes("ready")) {
      const { value, done } = await reader.read();
      if (done) throw new Error("worker exited before ready");
      text += new TextDecoder().decode(value);
    }
    reader.releaseLock();
    return child;
  };
  const samples: number[] = [];
  for (let round_ = 0; round_ < rounds; round_++) {
    const victim = await spawnWorker(true);
    const rescuer = await spawnWorker(false, true); // booted, claims nothing until the victim is dead
    const runId = uniqueRun("resume");
    await queue.start({ runId, input: { topic: "t" } });
    // The victim holds the job once step_2 has started and never finishes (its check hangs).
    const waitUntil = Date.now() + 20_000;
    for (;;) {
      const { state } = await engine.getView(runId);
      if (state.currentStage === "step_2" && (state.attempts.step_2 ?? 0) === 1) break;
      if (Date.now() > waitUntil) throw new Error("the victim never reached step_2");
      await Bun.sleep(5);
    }
    victim.kill("SIGKILL");
    const killedAt = performance.now();
    rescuer.kill("SIGUSR1"); // from here on the rescuer sweeps and claims, while the victim's lease is still running
    await victim.exited;
    for (;;) {
      const { state } = await engine.getView(runId);
      if (state.status === "done") break;
      if (performance.now() - killedAt > 30_000) throw new Error("the run never resumed");
      await Bun.sleep(10);
    }
    samples.push(performance.now() - killedAt);
    rescuer.kill("SIGKILL");
    await rescuer.exited;
  }
  return { ...timing, samples, rounds };
}

// ---- (f) two simultaneous decisions on one gate ----

async function simultaneousDecisions(store: () => EventStore, rounds: number) {
  const workflow = gateWorkflow("gate_bench");
  const shared = store();
  // Two engines on one store: their in-process locks are separate, so only the store can settle the race (as two servers would).
  const engineA = createWorkflowEngine({ workflow, store: shared, provider: fakeProvider() });
  const engineB = createWorkflowEngine({ workflow, store: shared, provider: fakeProvider() });
  const runIds = Array.from({ length: rounds }, () => uniqueRun("gate"));
  for (const runId of runIds) await engineA.start({ runId, input: { topic: "t" } });
  const losers: Record<string, number> = {};
  const started = performance.now();
  const batchSize = 16;
  for (let offset = 0; offset < runIds.length; offset += batchSize)
    await Promise.all(
      runIds.slice(offset, offset + batchSize).map(async (runId) => {
        const outcomes = await Promise.allSettled([
          engineA.decide(runId, "approval", { decision: "approve", decidedBy: "a" }),
          engineB.decide(runId, "approval", { decision: "reject", decidedBy: "b" }),
        ]);
        const wins = outcomes.filter((outcome) => outcome.status === "fulfilled").length;
        if (wins !== 1) throw new Error(`gate ${runId}: ${wins} decisions won, expected exactly 1`);
        for (const outcome of outcomes)
          if (outcome.status === "rejected") {
            const code = (outcome.reason as { code?: string }).code ?? "unknown";
            losers[code] = (losers[code] ?? 0) + 1;
          }
      }),
    );
  const seconds = (performance.now() - started) / 1000;
  for (const runId of runIds) {
    const { events } = await engineA.getView(runId);
    const decided = events.filter((event) => event.type === "gate_decided").length;
    if (decided !== 1) throw new Error(`gate ${runId}: ${decided} gate_decided events`);
  }
  return {
    rounds,
    decisionsPerSecond: Math.round((rounds * 2) / seconds),
    roundsPerSecond: Math.round(rounds / seconds),
    winnersPerRound: 1,
    loserErrors: losers,
  };
}

// ---- (g) answering an agent's question through the queue ----

async function answerThroughQueue(sql: Bun.SQL) {
  await sql.unsafe(await Bun.file(`${root}packages/kit-queue/sql/queue.sql`).text());
  await sql.unsafe("TRUNCATE jobs RESTART IDENTITY");
  const workflow = questionWorkflow("answer_bench");
  const events = createPostgresEventStore(fromBunSql(sql));
  const make = () =>
    createWorkflowEngine({
      workflow,
      store: events,
      provider: questionProvider(),
      autoAdvance: false,
    });
  const engine = make();
  const other = make(); // a second server: its own in-process lock, so only the store settles the race
  const stepStartedAt = new Map<string, number>();
  const watched = {
    ...engine,
    step: (runId: string) => {
      stepStartedAt.set(runId, performance.now());
      return engine.step(runId);
    },
  };
  const jobs = createPostgresStore(queueSql(sql));
  const queue = createWorkflowQueue({ engine: watched, store: jobs, attempts: 2 });
  const otherQueue = createWorkflowQueue({ engine: other, store: jobs, attempts: 2 });
  const worker = createWorker({
    driver: createPostgresDriver({ url: database.url }),
    timing: { pollMs: 60_000, sweepMs: 60_000, shutdownGraceMs: 2_000 },
    jobs: queue.jobs,
    queues: { workflow: 8 },
  });
  await worker.start();
  await Bun.sleep(300);
  const waitFor = async (runId: string, status: string) => {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const { state } = await engine.getView(runId);
      if (state.status === status) return state;
      if (Date.now() > deadline) throw new Error(`${runId}: still ${state.status}`);
      await Bun.sleep(5);
    }
  };
  const total = 200;
  const answerMs: number[] = [];
  const wakeMs: number[] = [];
  for (let index = 0; index < total; index++) {
    const runId = uniqueRun("answer");
    await queue.start({ runId, input: { topic: "t" } });
    const waiting = await waitFor(runId, "waiting_decision");
    const requestSeq = waiting.pendingDecision?.seq as number;
    stepStartedAt.delete(runId);
    const calledAt = performance.now();
    const outcomes = await Promise.allSettled([
      queue.answer(runId, requestSeq, { decision: "choose", decidedBy: "a", selection: ["a"] }),
      otherQueue.answer(runId, requestSeq, {
        decision: "choose",
        decidedBy: "b",
        selection: ["b"],
      }),
    ]);
    answerMs.push(performance.now() - calledAt);
    const wins = outcomes.filter((outcome) => outcome.status === "fulfilled").length;
    const refused = outcomes.filter(
      (outcome) =>
        outcome.status === "rejected" &&
        (outcome.reason as { code?: string }).code === "decision_already_answered",
    ).length;
    if (wins !== 1 || refused !== 1)
      throw new Error(`answer ${runId}: ${wins} winners, ${refused} already-answered refusals`);
    await waitFor(runId, "done");
    wakeMs.push((stepStartedAt.get(runId) as number) - calledAt);
  }
  await worker.stop(2_000);
  return {
    questions: total,
    simultaneousAnswers: 2,
    winnersPerQuestion: 1,
    bothAnswersSettledP50Ms: round(quantile(answerMs, 0.5), 1),
    bothAnswersSettledP99Ms: round(quantile(answerMs, 0.99), 1),
    answerToStepP50Ms: round(quantile(wakeMs, 0.5), 1),
    answerToStepP99Ms: round(quantile(wakeMs, 0.99), 1),
  };
}

// ---- run everything ----

async function repeated<T>(label: string, run: () => Promise<T>): Promise<T> {
  const runs: T[] = [];
  for (let repeat = 0; repeat < REPEATS; repeat++) {
    runs.push(await cleanRun(label, run));
    console.error(`${label}: run ${repeat + 1}/${REPEATS} done`);
  }
  return medianTree(runs);
}

try {
  const sql = new Bun.SQL(database.url, { max: 20 });
  const db = fromBunSql(sql);
  await migrateWorkflowEvents(db);
  const machine = await describeMachine();

  // BENCH_ONLY=resume,gate runs just those sections and publishes nothing (for development).
  const only = Bun.env.BENCH_ONLY?.split(",");
  const want = (name: string) => !only || only.includes(name);
  const skipped = async <T>(): Promise<T> => undefined as T;
  // Each section is saved as soon as it is measured: one that never gets a quiet machine does not throw the others away.
  const publish = (name: string, value: unknown) => {
    if (only || value === undefined) return;
    mergeBenchResults(
      {
        environment: machine,
        workflow: {
          postgres: database.version,
          repeats: REPEATS,
          quality: qualityLog,
          [name]: value,
        },
      },
      ["workflow"],
    );
  };
  const append = want("append")
    ? {
        memory: await repeated("append memory", () => appendRates(createMemoryEventStore(), 20)),
        postgres: await repeated("append postgres", () =>
          appendRates(createPostgresEventStore(db), 1),
        ),
      }
    : undefined;
  publish("append", append);
  const reducer = want("reducer")
    ? await repeated("reducer", async () => reducerTimes())
    : undefined;
  publish("reducer", reducer);
  const engine = want("engine") ? await repeated("engine", () => engineOverhead(db)) : undefined;
  publish("engine", engine);
  const memory = want("memory") ? await repeated("memory", memoryPerRun) : undefined;
  publish("memory", memory);
  const wake = want("wake") ? await repeated("wake", () => wakeLatency(sql)) : await skipped();
  publish("wake", wake);
  const recoverySamples: number[] = [];
  let recoveryTiming = { leaseMs: 0, heartbeatMs: 0, sweepMs: 0 };
  for (let repeat = 0; want("resume") && repeat < REPEATS; repeat++) {
    const result = await cleanRun("resume", () => resumeAfterKill(sql, 5));
    recoverySamples.push(...result.samples);
    recoveryTiming = {
      leaseMs: result.leaseMs,
      heartbeatMs: result.heartbeatMs,
      sweepMs: result.sweepMs,
    };
    console.error(`resume: run ${repeat + 1}/${REPEATS} done`);
  }
  const resume = want("resume")
    ? {
        ...recoveryTiming,
        samples: recoverySamples.length,
        p50Ms: Math.round(median(recoverySamples)),
        maxMs: Math.round(Math.max(...recoverySamples)),
        minMs: Math.round(Math.min(...recoverySamples)),
      }
    : undefined;
  publish("resume", resume);
  const gate = want("gate")
    ? {
        memory: await repeated("gate memory", () =>
          simultaneousDecisions(() => createMemoryEventStore(), 400),
        ),
        postgres: await repeated("gate postgres", () =>
          simultaneousDecisions(() => createPostgresEventStore(db), 400),
        ),
      }
    : undefined;

  publish("gate", gate);
  const answer = want("answer")
    ? await repeated("answer", () => answerThroughQueue(sql))
    : undefined;
  publish("answer", answer);
  console.log(
    JSON.stringify({ append, reducer, engine, memory, wake, resume, gate, answer }, null, 2),
  );
  await sql.close();
} finally {
  for (const child of children) child.kill("SIGKILL");
  await database.stop();
}
