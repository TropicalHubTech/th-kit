import { describe, expect, test } from "bun:test";
import {
  actionStage,
  agentStage,
  defineWorkflow,
  gateStage,
  WorkflowDeclarationError,
} from "./index.ts";
import {
  createMemoryEventStore,
  runEventStoreConformance,
  runWorkflowConformance,
} from "./testing.ts";

runEventStoreConformance("memory", async () => ({ store: createMemoryEventStore() }));
runWorkflowConformance("memory", async () => ({ store: createMemoryEventStore() }));

const agent = agentStage({
  name: "write",
  system: "Write.",
  input: { schema: (value) => value, build: () => ({}) },
  output: { schema: (value) => value },
});
const gate = gateStage({ name: "review", decisions: { approve: { to: "continue" } } });

describe("defineWorkflow says what to fix", () => {
  const expectDeclarationError = (build: () => unknown, text: RegExp) => {
    expect(build).toThrow(WorkflowDeclarationError);
    expect(build).toThrow(text);
  };
  test("rejects empty, duplicated and reserved stage names", () => {
    expectDeclarationError(() => defineWorkflow({ key: "w", stages: [] }), /no stages/);
    expectDeclarationError(
      () => defineWorkflow({ key: "w", stages: [agent, agent] }),
      /declared twice/,
    );
    expectDeclarationError(
      () => defineWorkflow({ key: "w", stages: [{ ...agent, name: "done" } as never] }),
      /reserved/,
    );
  });
  test("an action must sit behind an earlier gate", () => {
    const publish = actionStage({
      name: "publish",
      requires: "review",
      perform: async () => ({ action: "a", result: {} }),
    });
    expectDeclarationError(
      () => defineWorkflow({ key: "w", stages: [agent, publish, gate] }),
      /earlier/,
    );
    expectDeclarationError(
      () =>
        defineWorkflow({ key: "w", stages: [agent, { ...publish, requires: "write" } as never] }),
      /not a gate/,
    );
    expect(() => defineWorkflow({ key: "w", stages: [agent, gate, publish] })).not.toThrow();
  });
  test("a gate may only send the run back to an earlier agent or check stage, and an edit needs reviews", () => {
    const back = (goto: string) =>
      gateStage({
        name: "review",
        reviews: "write",
        decisions: { reject: { goto, feedback: "comment" } },
      });
    expectDeclarationError(
      () => defineWorkflow({ key: "w", stages: [agent, back("review")] }),
      /earlier agent or check/,
    );
    expectDeclarationError(
      () => defineWorkflow({ key: "w", stages: [agent, back("missing")] }),
      /not a stage/,
    );
    expectDeclarationError(
      () =>
        defineWorkflow({
          key: "w",
          stages: [agent, gateStage({ name: "review", decisions: { edit: { to: "continue" } } })],
        }),
      /reviews no stage/,
    );
  });
  test("an agent needs a system prompt and schemas; a signal may only point at real stages", () => {
    expectDeclarationError(
      () => defineWorkflow({ key: "w", stages: [{ ...agent, system: " " } as never] }),
      /system prompt/,
    );
    expectDeclarationError(
      () =>
        defineWorkflow({
          key: "w",
          stages: [agent, gate],
          signals: {
            ping: { payload: (value) => value, rules: [{ effects: [{ invalidate: "write" }] }] },
          },
        }),
      /only a gate/,
    );
  });
});
