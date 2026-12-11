import { describe, expect, test } from "bun:test";
import { createFakeProvider } from "@tropicalhub/kit-ai";
import { createMemoryQueue, createWorker } from "@tropicalhub/kit-queue";
import {
  createWorkflowEngine,
  createMemoryEventStore,
  DecisionAlreadyAnsweredError,
  DecisionInvalidError,
  DecisionNotOpenError,
  WorkflowDeclarationError,
} from "./index.ts";
import { createWorkflowQueue } from "./queue.ts";
import { createReferenceWorkflow } from "./testing.ts";

interface Shared {
  effects: { published: string[]; shipped: string[] };
  store: ReturnType<typeof createMemoryEventStore>;
  driver: ReturnType<typeof createMemoryQueue>;
}

function build(attempts?: number, shared?: Shared) {
  const effects = shared?.effects ?? { published: [] as string[], shipped: [] as string[] };
  const workflow = createReferenceWorkflow(effects);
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
