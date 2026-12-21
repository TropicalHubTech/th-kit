import { describe, expect, test } from "bun:test";
import { createFakeProvider } from "@tropicalhub/kit-ai";
import { createFakeClock, createMemoryQueue, createWorker } from "@tropicalhub/kit-queue";
import {
  createWorkflowEngine,
  createMemoryEventStore,
  DecisionAlreadyAnsweredError,
  DecisionInvalidError,
  DecisionNotOpenError,
  GateNotOpenError,
  HeldSignalError,
  RunAlreadyExistsError,
  WorkflowDeclarationError,
} from "./index.ts";
import { createWorkflowQueue } from "./queue.ts";
import { createReferenceWorkflow } from "./testing.ts";

interface Shared {
  effects: {
    published: string[];
    shipped: string[];
    onPublish?: (idempotencyKey: string) => void | Promise<void>;
  };
  store: ReturnType<typeof createMemoryEventStore>;
  autoRetry?: boolean;
  driver: ReturnType<typeof createMemoryQueue>;
}

/** Holds the first `publish` until `release()`: a step that is in flight for as long as the test wants. */
function holdPublish(effects: Shared["effects"]) {
  const entered = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  let calls = 0;
  effects.onPublish = async () => {
    calls++;
    if (calls > 1) return;
    entered.resolve();
    await held.promise;
  };
  return { entered: entered.promise, release: () => held.resolve(), calls: () => calls };
}

function build(attempts?: number, shared?: Shared) {
  const effects = shared?.effects ?? { published: [] as string[], shipped: [] as string[] };
  const workflow = createReferenceWorkflow(effects, { autoRetry: shared?.autoRetry ?? true });
  const store = shared?.store ?? createMemoryEventStore();
  const provider = createFakeProvider({
    respond: (request) =>
      request.schemaName === "analyze"
        ? { outcome: "resolved", output: { notes: "n", secret: "s" } }
        : { text: "A clean draft." },
  });
  const engine = createWorkflowEngine({ workflow, store, provider, autoAdvance: false });
  const driver = shared?.driver ?? createMemoryQueue();
  const queue = createWorkflowQueue({
    engine,
    store: driver.store,
    ...(attempts ? { attempts } : {}),
  });
  const worker = createWorker({ driver, jobs: queue.jobs, queues: { workflow: 2 } });
  /** Drains the queue: every step enqueues the next one until the run pauses. */
  const drain = async () => {
    for (let round = 0; round < 50; round++) if ((await worker.processAvailable()) === 0) return;
    throw new Error("the queue never drained");
  };
  return { engine, queue, worker, drain, effects, provider, store, driver };
}

describe("workflow on kit-queue: one job per step", () => {
  test("start enqueues; the worker runs the steps to the gate; a decision enqueues the rest; nothing is queued while paused", async () => {
    const { engine, queue, worker, drain, effects } = build();
    const started = await queue.start({ runId: "r1", input: { topic: "t" } });
    expect(started.currentStage).toBe("analyze"); // nothing ran inside the call
    await drain();
    expect((await engine.getView("r1")).state.currentStage).toBe("legal");
    expect(await worker.processAvailable()).toBe(0);

    await queue.decide("r1", "legal", { decision: "approve", decidedBy: "r" });
    await drain();
    await queue.decide("r1", "review", { decision: "approve", decidedBy: "r" });
    await drain();
    await queue.decide("r1", "release", { decision: "approve", decidedBy: "r" });
    await drain();
    expect((await engine.getView("r1")).state.status).toBe("done");
    expect(effects.published).toHaveLength(1);
    await worker.stop();
  });

  test("a signal is delivered through the queue once, however many times the webhook repeats", async () => {
    const { engine, queue, worker, drain } = build();
    await queue.start({ runId: "r2", input: { topic: "t" } });
    await drain();
    const delivery = { name: "customer_replied", key: "m1", payload: { text: "hi" } };
    const first = await queue.deliverSignal("r2", delivery);
    const second = await queue.deliverSignal("r2", delivery);
    expect([first.created, second.created]).toEqual([true, false]);
    await drain();
    const { events } = await engine.getView("r2");
    expect(events.filter((event) => event.type === "signal_received")).toHaveLength(1);
    await worker.stop();
  });

  test("a signal whose delivery died is delivered when the webhook repeats it", async () => {
    const { engine, queue, drain, driver } = build();
    await queue.start({ runId: "r-dead", input: { topic: "t" } });
    await drain();
    const delivery = { name: "customer_replied", key: "m1", payload: { text: "hi" } };
    const first = await queue.deliverSignal("r-dead", delivery);
    await driver.store.claim({
      queue: "workflow",
      workerId: "crashed",
      kinds: [queue.signalJob.kind],
      limit: 1,
    });
    await driver.store.fail(first.id, "crashed", "database away", { clearPayload: false });
    expect(await queue.deliverSignal("r-dead", delivery)).toEqual({ id: first.id, created: false });
    await drain();
    const received = async () =>
      (await engine.getView("r-dead")).events.filter((event) => event.type === "signal_received");
    expect(await received()).toHaveLength(1);
    // Delivered: one more repeat changes nothing.
    await queue.deliverSignal("r-dead", delivery);
    await drain();
    expect(await received()).toHaveLength(1);
  });

  test("resume of a run whose step job died enqueues a fresh step", async () => {
    const { engine, queue, worker, drain, provider } = build();
    provider.script(
      () => {
        throw new Error("crash");
      },
      () => {
        throw new Error("crash");
      },
    );
    await queue.start({ runId: "r3", input: { topic: "t" } });
    await drain();
    expect((await engine.getView("r3")).state.status).toBe("needs_intervention");
    await queue.resume("r3", { by: "ops" });
    await drain();
    expect((await engine.getView("r3")).state.currentStage).toBe("legal");
    await worker.stop();
  });

  describe("one executor per run, across processes", () => {
    /** Two processes (engine and worker each) over one log and one queue, with the `publish` step queued. */
    async function beforePublish(runId: string) {
      const first = build();
      const second = build(undefined, first);
      await first.queue.start({ runId, input: { topic: "t" } });
      await first.drain();
      await first.queue.decide(runId, "legal", { decision: "approve", decidedBy: "r" });
      await first.drain();
      await first.queue.decide(runId, "review", { decision: "approve", decidedBy: "r" });
      const published = async () =>
        (await first.engine.getView(runId)).events.filter(
          (event) => event.type === "action_executed" && event.stage === "publish",
        ).length;
      const stop = () => Promise.all([first.worker.stop(), second.worker.stop()]);
      return { first, second, published, stop };
    }

    test("resume clicked while the step is in flight queues nothing and runs nothing twice", async () => {
      const { first, second, published, stop } = await beforePublish("p1");
      const hold = holdPublish(first.effects);
      const running = first.worker.processAvailable();
      await hold.entered;
      expect((await second.queue.kick("p1", { fresh: true }))?.created).toBe(false);
      await second.queue.resume("p1", { by: "ana" });
      await second.queue.resume("p1", { by: "bia" });
      expect(await second.worker.processAvailable()).toBe(0);
      hold.release();
      await running;
      await first.drain();
      expect(hold.calls()).toBe(1);
      expect(await published()).toBe(1);
      expect((await first.engine.getView("p1")).state.currentStage).toBe("release");
      await stop();
    });

    test("a signal delivered while a step is in flight waits for it instead of running it again", async () => {
      const { first, second, published, stop } = await beforePublish("p2");
      const hold = holdPublish(first.effects);
      const running = first.worker.processAvailable();
      await hold.entered;
      await second.queue.deliverSignal("p2", {
        name: "customer_replied",
        key: "m1",
        payload: { text: "hi" },
      });
      expect(await second.worker.processAvailable()).toBe(1); // the delivery, not the step
      hold.release();
      await running;
      await first.drain();
      expect(hold.calls()).toBe(1);
      expect(await published()).toBe(1);
      expect((await first.engine.getView("p2")).state.currentStage).toBe("release");
      await stop();
    });

    test("recovery adds no step while one already waits, and two of them on an orphaned run add one", async () => {
      const { first, stop } = await beforePublish("p3");
      expect((await first.queue.kick("p3", { fresh: true }))?.created).toBe(false);
      await first.drain();
      // Orphaned: the decision reached the log and the caller died before enqueueing.
      await first.engine.decide("p3", "release", { decision: "approve", decidedBy: "r" });
      expect((await first.queue.kick("p3", { fresh: true }))?.created).toBe(true);
      expect((await first.queue.kick("p3", { fresh: true }))?.created).toBe(false);
      await first.drain();
      expect((await first.engine.getView("p3")).state.status).toBe("done");
      await stop();
    });

    test("the step that follows a decision is queued even while the job that opened the gate is still finishing", async () => {
      const { first, stop } = await beforePublish("p4");
      // A job of this run that is running in the queue (claimed, not completed).
      const [job] = await first.driver.store.claim({
        queue: "workflow",
        workerId: "slow",
        kinds: [first.queue.stepJob.kind],
        limit: 1,
      });
      expect(job).toBeDefined();
      expect((await first.queue.kick("p4"))?.created).toBe(true);
      expect((await first.queue.kick("p4"))?.created).toBe(false);
      expect(await first.worker.processAvailable()).toBe(0); // it waits for the running one
      await first.driver.store.complete(job?.id as string, "slow", { clearPayload: false });
      await first.drain();
      expect((await first.engine.getView("p4")).state.currentStage).toBe("release");
      await stop();
    });
  });

  test("resuming a paused run queues its step even while the job that paused it is still finishing", async () => {
    const { engine, queue, driver, drain, worker, provider } = build();
    const fail = () => {
      throw new Error("crash");
    };
    provider.script(fail, fail);
    await queue.start({ runId: "p5", input: { topic: "t" } });
    await drain();
    expect((await engine.getView("p5")).state.status).toBe("needs_intervention");
    // The job that paused the run has not completed yet.
    await driver.store.enqueue({
      queue: "workflow",
      kind: queue.stepJob.kind,
      payload: { runId: "p5" },
      maxAttempts: 1,
      concurrencyKey: `${queue.stepJob.kind}:p5`,
    });
    const [finishing] = await driver.store.claim({
      queue: "workflow",
      workerId: "slow",
      kinds: [queue.stepJob.kind],
      limit: 1,
    });
    await queue.resume("p5", { by: "ops" });
    await driver.store.complete(finishing?.id as string, "slow", { clearPayload: false });
    await drain();
    expect((await engine.getView("p5")).state.currentStage).toBe("legal");
    await worker.stop();
  });

  test("a resume that read the run as running and wrote after its step paused it still queues a step", async () => {
    const { engine, store, driver, drain, worker } = build();
    // The step in flight pauses the run between the queue reading it and the engine writing the resume.
    const queue = createWorkflowQueue({
      engine: {
        ...engine,
        resume: async (runId, input) => {
          const log = await store.load(runId);
          await store.append(runId, log.length, [
            { type: "intervention_requested", stage: "analyze", reason: "The step failed." },
          ]);
          return engine.resume(runId, input);
        },
      },
      store: driver.store,
    });
    await queue.start({ runId: "p9", input: { topic: "t" } });
    const [finishing] = await driver.store.claim({
      queue: "workflow",
      workerId: "slow",
      kinds: [queue.stepJob.kind],
      limit: 1,
    });
    await queue.resume("p9", { by: "ops" });
    await driver.store.complete(finishing?.id as string, "slow", { clearPayload: false });
    await drain();
    expect((await engine.getView("p9")).state.currentStage).toBe("legal");
    await worker.stop();
  });

  test("an action without automatic retry is not repeated by the job retry after its result could not be written", async () => {
    const clock = createFakeClock();
    const inner = createMemoryEventStore();
    let outages = 1;
    const store = {
      ...inner,
      async append(...args: Parameters<typeof inner.append>) {
        if (outages > 0 && args[2].some((payload) => payload.type === "action_executed")) {
          outages--;
          throw new Error("the log is unavailable");
        }
        return inner.append(...args);
      },
    };
    const effects = { published: [] as string[], shipped: [] as string[] };
    const driver = createMemoryQueue({ clock });
    const { engine, queue, worker, drain } = build(3, {
      effects,
      store,
      driver,
      autoRetry: false,
    });
    await queue.start({ runId: "p6", input: { topic: "t" } });
    await drain();
    await queue.decide("p6", "legal", { decision: "approve", decidedBy: "r" });
    await drain();
    await queue.decide("p6", "review", { decision: "approve", decidedBy: "r" });
    await drain();
    clock.advance(10 * 60_000); // past the backoff of the failed job
    await drain();
    expect(effects.published).toHaveLength(1);
    expect((await engine.getView("p6")).state.intervention?.cause).toBe("not_retryable");
    await worker.stop();
  });

  test("a start or a decision whose step was never enqueued is healed by the same call again, which is still refused", async () => {
    const driver = createMemoryQueue();
    const enqueueJob = driver.store.enqueue.bind(driver.store);
    let outages = 0;
    driver.store.enqueue = async (job) => {
      if (outages-- > 0) throw new Error("the queue is unavailable");
      return enqueueJob(job);
    };
    const effects: Shared["effects"] = { published: [], shipped: [] };
    const { engine, queue, worker, drain } = build(undefined, {
      effects,
      store: createMemoryEventStore(),
      driver,
    });
    const start = () => queue.start({ runId: "p8", input: { topic: "t" } });
    const decide = () => queue.decide("p8", "legal", { decision: "approve", decidedBy: "r" });
    outages = 1;
    await expect(start()).rejects.toThrow("the queue is unavailable");
    await expect(start()).rejects.toBeInstanceOf(RunAlreadyExistsError);
    await drain();
    expect((await engine.getView("p8")).state.currentStage).toBe("legal");
    outages = 1;
    await expect(decide()).rejects.toThrow("the queue is unavailable");
    await expect(decide()).rejects.toBeInstanceOf(GateNotOpenError);
    await drain();
    expect((await engine.getView("p8")).state.currentStage).toBe("review");
    await worker.stop();
  });

  test("a resume with a held signal whose step was never enqueued is healed by the same call again", async () => {
    const effects: Shared["effects"] = {
      published: [],
      shipped: [],
      onPublish: () => {
        throw new Error("the send got no answer");
      },
    };
    const driver = createMemoryQueue();
    const enqueueJob = driver.store.enqueue.bind(driver.store);
    let outages = 0;
    driver.store.enqueue = async (job) => {
      if (outages-- > 0) throw new Error("the queue is unavailable");
      return enqueueJob(job);
    };
    const { engine, queue, worker, drain } = build(undefined, {
      effects,
      store: createMemoryEventStore(),
      driver,
      autoRetry: false,
    });
    const by = { decision: "approve", decidedBy: "r" };
    await queue.start({ runId: "p7", input: { topic: "t" } });
    await drain();
    await queue.decide("p7", "legal", by);
    await drain();
    await queue.decide("p7", "review", by);
    await drain();
    const { state } = await engine.signal("p7", { name: "revoke", key: "1", payload: {} });
    const seq = state.heldRewind?.seq as number;
    effects.onPublish = () => {};
    const dismiss = { by: "ops", heldSignal: { choice: "dismiss" as const, seq } };
    outages = 1;
    await expect(queue.resume("p7", dismiss)).rejects.toThrow("the queue is unavailable");
    // Only the same answer by the same person is a repeat.
    await expect(queue.resume("p7", { ...dismiss, by: "bia" })).rejects.toBeInstanceOf(
      HeldSignalError,
    );
    await expect(
      queue.resume("p7", { by: "ops", heldSignal: { choice: "apply", seq } }),
    ).rejects.toBeInstanceOf(HeldSignalError);
    await expect(
      queue.resume("p7", { by: "ops", heldSignal: { choice: "dismiss", seq: seq - 1 } }),
    ).rejects.toBeInstanceOf(HeldSignalError);
    await queue.resume("p7", dismiss);
    await drain();
    expect((await engine.getView("p7")).state.currentStage).toBe("release");
    expect(effects.published).toHaveLength(1);
    await worker.stop();
  });

  test("refuses an engine that runs steps inside the call", () => {
    const effects = { published: [], shipped: [] };
    const engine = createWorkflowEngine({
      workflow: createReferenceWorkflow(effects),
      store: createMemoryEventStore(),
      provider: createFakeProvider(),
    });
    expect(() => createWorkflowQueue({ engine, store: createMemoryQueue().store })).toThrow(
      WorkflowDeclarationError,
    );
  });

  describe("answering an agent's question", () => {
    const question = {
      kind: "choice",
      question: "Which path?",
      options: [
        { id: "a", label: "Fast", consequences: "Cheaper, riskier.", recommended: true },
        { id: "b", label: "Slow", consequences: "Safer, costs more." },
      ],
    };
    const choose = (by: string, option: string) => ({
      decision: "choose",
      decidedBy: by,
      selection: [option],
    });
    async function askedRun(runId: string, shared?: Shared) {
      const setup = build(undefined, shared);
      setup.provider.script({ outcome: "needs_decision", request: question });
      await setup.queue.start({ runId, input: { topic: "t" } });
      await setup.drain();
      const state = (await setup.engine.getView(runId)).state;
      expect(state.status).toBe("waiting_decision");
      return { ...setup, requestSeq: state.pendingDecision?.seq as number };
    }
    const answeredEvents = async (setup: ReturnType<typeof build>, runId: string) =>
      (await setup.engine.getView(runId)).events.filter(
        (event) => event.type === "decision_answered",
      );

    test("the answer is recorded with who gave it and the next step is enqueued; nothing is queued while the question is open", async () => {
      const setup = await askedRun("a1");
      expect(await setup.worker.processAvailable()).toBe(0);
      const state = await setup.queue.answer("a1", setup.requestSeq, choose("ana", "b"));
      expect(state.status).toBe("running");
      expect(await answeredEvents(setup, "a1")).toMatchObject([
        { decision: { decidedBy: "ana", selection: ["b"] } },
      ]);
      await setup.drain();
      expect((await setup.engine.getView("a1")).state.currentStage).toBe("legal");
      await setup.worker.stop();
    });

    test("an invalid answer, a stale question and a closed run are refused and enqueue nothing", async () => {
      const setup = await askedRun("a2");
      await expect(
        setup.queue.answer("a2", setup.requestSeq, choose("ana", "zzz")),
      ).rejects.toBeInstanceOf(DecisionInvalidError);
      await expect(
        setup.queue.answer("a2", setup.requestSeq + 9, choose("ana", "a")),
      ).rejects.toBeInstanceOf(DecisionNotOpenError);
      expect(await setup.worker.processAvailable()).toBe(0);
      expect(await answeredEvents(setup, "a2")).toHaveLength(0);
      await setup.worker.stop();
    });

    test("the first answer wins; a repeat is refused with the typed error and queues no second step", async () => {
      const setup = await askedRun("a3");
      const outcomes = await Promise.allSettled([
        setup.queue.answer("a3", setup.requestSeq, choose("first", "a")),
        setup.queue.answer("a3", setup.requestSeq, choose("second", "b")),
      ]);
      expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
      const refused = outcomes.find((outcome) => outcome.status === "rejected");
      expect((refused as PromiseRejectedResult).reason).toBeInstanceOf(
        DecisionAlreadyAnsweredError,
      );
      expect(await answeredEvents(setup, "a3")).toHaveLength(1);
      await setup.drain();
      await expect(
        setup.queue.answer("a3", setup.requestSeq, choose("third", "a")),
      ).rejects.toBeInstanceOf(DecisionAlreadyAnsweredError);
      expect(await setup.worker.processAvailable()).toBe(0);
      await setup.queue.decide("a3", "legal", { decision: "approve", decidedBy: "r" });
      await setup.drain();
      await setup.queue.decide("a3", "review", { decision: "approve", decidedBy: "r" });
      await setup.drain();
      await setup.queue.decide("a3", "release", { decision: "approve", decidedBy: "r" });
      await setup.drain();
      expect(setup.effects.published).toHaveLength(1);
      await setup.worker.stop();
    });

    test("an answer whose step was never enqueued (the caller died after writing) is healed by the repeat, which is still refused", async () => {
      const setup = await askedRun("a4");
      await setup.engine.answer("a4", choose("ana", "a"), { requestSeq: setup.requestSeq });
      expect(await setup.worker.processAvailable()).toBe(0); // the answer was written, the step was not queued
      await expect(
        setup.queue.answer("a4", setup.requestSeq, choose("ana", "a")),
      ).rejects.toBeInstanceOf(DecisionAlreadyAnsweredError);
      await setup.drain();
      expect((await setup.engine.getView("a4")).state.currentStage).toBe("legal");
      await setup.worker.stop();
    });

    test("another worker, with its own engine over the same log, takes the run on after the answer", async () => {
      const first = await askedRun("a5");
      await first.queue.answer("a5", first.requestSeq, choose("ana", "a"));
      await first.worker.stop();
      const second = build(undefined, first);
      second.provider.script({ outcome: "resolved", output: { notes: "n", secret: "s" } });
      await second.drain();
      expect((await second.engine.getView("a5")).state.currentStage).toBe("legal");
      expect(await answeredEvents(second, "a5")).toHaveLength(1);
      await second.worker.stop();
    });
  });
});
