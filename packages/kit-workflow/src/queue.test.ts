import { describe, expect, test } from "bun:test";
import { createFakeProvider } from "@tropicalhub/kit-ai";
import { createMemoryQueue, createWorker } from "@tropicalhub/kit-queue";
import { createWorkflowEngine, createMemoryEventStore, WorkflowDeclarationError } from "./index.ts";
import { createWorkflowQueue } from "./queue.ts";
import { createReferenceWorkflow } from "./testing.ts";

function build(attempts?: number) {
  const effects = { published: [] as string[], shipped: [] as string[] };
  const workflow = createReferenceWorkflow(effects);
  const store = createMemoryEventStore();
  const provider = createFakeProvider({
    respond: (request) =>
      request.schemaName === "analyze"
        ? { outcome: "resolved", output: { notes: "n", secret: "s" } }
        : { text: "A clean draft." },
  });
  const engine = createWorkflowEngine({ workflow, store, provider, autoAdvance: false });
  const driver = createMemoryQueue();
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
  return { engine, queue, worker, drain, effects, provider };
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
});
