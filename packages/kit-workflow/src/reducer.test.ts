import { describe, expect, test } from "bun:test";
import {
  agentStage,
  applyEvent,
  defineWorkflow,
  reduceEvents,
  type WorkflowEvent,
} from "./index.ts";

const workflow = defineWorkflow<{ topic: string }>({
  key: "reducer_test",
  stages: [
    agentStage({
      name: "draft",
      system: "Write.",
      input: { schema: (value) => value as { topic: string }, build: ({ state }) => state.input },
      output: { schema: (value) => value as { text: string } },
    }),
  ],
  signals: { note: { payload: (value) => value, rules: [{ effects: [{ attach: true }] }] } },
});

const at = "2026-01-01T00:00:00.000Z";
const started: WorkflowEvent = {
  type: "run_started",
  workflow: "reducer_test",
  input: { topic: "t" },
  runId: "r",
  seq: 1,
  at,
};
const signal = (seq: number, key: string): WorkflowEvent => ({
  type: "signal_received",
  name: "note",
  key,
  payload: { seq },
  runId: "r",
  seq,
  at,
});

describe("reducer purity and the in-place fast path of reduceEvents", () => {
  test("applyEvent never changes the state it was given, so a caller's earlier state stays valid", () => {
    const before = reduceEvents(workflow, [started, signal(2, "a")]);
    const snapshot = structuredClone(before);
    applyEvent(workflow, before, signal(3, "b"));
    expect(before).toEqual(snapshot);
  });

  test("reduceEvents gives the same state as folding the pure applyEvent, duplicate signals included", () => {
    const log: WorkflowEvent[] = [started];
    for (let seq = 2; seq <= 60; seq++) log.push(signal(seq, `k${seq % 40}`));
    let folded = null as ReturnType<typeof reduceEvents<{ topic: string }>>;
    for (const event of log) folded = applyEvent(workflow, folded, event);
    expect(reduceEvents(workflow, log)).toEqual(folded);
    expect(folded?.context.length).toBe(40);
  });

  test("replaying a long log is linear: 20,000 attached signals rebuild in seconds, not minutes", () => {
    const log: WorkflowEvent[] = [started];
    for (let seq = 2; seq <= 20_000; seq++) log.push(signal(seq, `k${seq}`));
    const begin = performance.now();
    const state = reduceEvents(workflow, log);
    // Linear replay takes milliseconds; copying the collections on every event took over 10 s. The bound sits far from both.
    expect(performance.now() - begin).toBeLessThan(3_000);
    expect(state?.context.length).toBe(19_999);
  }, 120_000);
});
