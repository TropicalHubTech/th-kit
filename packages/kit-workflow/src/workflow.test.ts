import { describe, expect, test } from "bun:test";
import {
  actionStage,
  agentStage,
  createWorkflowEngine,
  criticalActionDecisionSpec,
  defineWorkflow,
  gateStage,
  parseChoiceDecision,
  parseChoiceRequest,
  parseCriticalActionRequest,
  WorkflowDeclarationError,
} from "./index.ts";
import { createFakeProvider } from "@tropicalhub/kit-ai";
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

describe("typed requests", () => {
  const option = (id: string, recommended = false) => ({
    id,
    label: id,
    consequences: "c",
    ...(recommended ? { recommended } : {}),
  });
  test("a choice offers 2 or 3 options with unique ids and exactly one recommended", () => {
    const ok = { question: "q", options: [option("a", true), option("b")] };
    expect(parseChoiceRequest(ok).options).toHaveLength(2);
    expect(() => parseChoiceRequest({ ...ok, options: [option("a", true)] })).toThrow(/2 or 3/);
    expect(() => parseChoiceRequest({ ...ok, options: [option("a"), option("b")] })).toThrow(
      /exactly one/,
    );
    expect(() => parseChoiceRequest({ ...ok, options: [option("a", true), option("a")] })).toThrow(
      /unique/,
    );
  });
  test("a multiple choice accepts several ids, a single one exactly one, and no id outside the options", () => {
    const single = parseChoiceRequest({ question: "q", options: [option("a", true), option("b")] });
    const multiple = parseChoiceRequest({
      question: "q",
      multiple: true,
      options: [option("a", true), option("b")],
    });
    const choose = (selection: string[]) => ({ decision: "choose", decidedBy: "r", selection });
    expect(() => parseChoiceDecision(choose(["a", "b"]), single)).toThrow(/exactly one/);
    expect(parseChoiceDecision(choose(["a", "b"]), multiple).selection).toEqual(["a", "b"]);
    expect(() => parseChoiceDecision(choose(["x"]), multiple)).toThrow(/not one of/);
  });
  test("a critical action needs what it does, impact, rationale and a recommendation", () => {
    const base = {
      whatItDoes: "w",
      impact: "i",
      rationale: "r",
      recommendation: { verdict: "approve", reason: "ok" },
    };
    expect(parseCriticalActionRequest(base).recommendation.verdict).toBe("approve");
    expect(() => parseCriticalActionRequest({ ...base, impact: "" })).toThrow(/impact/);
    expect(() =>
      parseCriticalActionRequest({ ...base, recommendation: { verdict: "maybe", reason: "x" } }),
    ).toThrow(/verdict/);
  });
});

describe("gate and outcome declarations", () => {
  const publish = actionStage({
    name: "publish",
    requires: "review",
    perform: async () => ({ action: "a", result: {} }),
  });
  const decisionGate = (extra: Record<string, unknown>) =>
    gateStage({ name: "release", decisions: { approve: { to: "continue" } }, ...extra } as never);
  test("requireRecommendation needs a request and a path that goes back or ends the run, never forward", () => {
    expect(() =>
      defineWorkflow({ key: "w", stages: [agent, decisionGate({ requireRecommendation: true })] }),
    ).toThrow(/onNotRecommended/);
    expect(() =>
      defineWorkflow({
        key: "w",
        stages: [
          agent,
          decisionGate({
            request: { schema: (v: unknown) => v, build: () => ({}) },
            requireRecommendation: true,
            onNotRecommended: { to: "continue" },
          }),
        ],
      }),
    ).toThrow(/forward/);
  });
  test("a rework may not clear an action that already ran", () => {
    expect(() =>
      defineWorkflow({
        key: "w",
        stages: [
          agent,
          gate,
          publish,
          gateStage({
            name: "release",
            decisions: { reject: { goto: "write", feedback: "comment" } },
          }),
        ],
      }),
    ).toThrow(/cannot clear an action/);
  });
});

describe("a needs_decision nobody recommends", () => {
  test("is refused as an attempt with the reason, and the next attempt may take another path", async () => {
    const asks = agentStage({
      name: "plan",
      system: "Plan.",
      input: {
        schema: (value) => value,
        build: ({ state }) => ({ violations: state.lastViolations }),
      },
      output: { schema: (value) => value },
      outcomes: { needsDecision: criticalActionDecisionSpec(), blockedExternal: true },
    });
    const request = (verdict: string) => ({
      outcome: "needs_decision",
      request: {
        whatItDoes: "w",
        impact: "i",
        rationale: "r",
        recommendation: { verdict, reason: `because ${verdict}` },
      },
    });
    const provider = createFakeProvider();
    provider.script(request("reject"), request("approve"));
    const engine = createWorkflowEngine({
      workflow: defineWorkflow({ key: "w", policy: { maxStageAttempts: 3 }, stages: [asks] }),
      store: createMemoryEventStore(),
      provider,
    });
    const state = await engine.start({ runId: "r", input: {} });
    expect(state.status).toBe("waiting_decision");
    const second = JSON.parse(provider.calls[1]?.messages[0]?.content ?? "{}") as {
      violations: { rule: string }[];
    };
    expect(second.violations[0]?.rule).toBe("not_recommended");
    const { events } = await engine.getView("r");
    expect(events.filter((event) => event.type === "decision_requested")).toHaveLength(1);
  });
});
