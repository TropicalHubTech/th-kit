import { describe, expect, test } from "bun:test";
import {
  actionStage,
  agentStage,
  applyEvent,
  createWorkflowEngine,
  criticalActionDecisionSpec,
  defineWorkflow,
  gateStage,
  InvariantError,
  parseChoiceDecision,
  parseChoiceRequest,
  parseCriticalActionRequest,
  VersionChangeNotAllowedError,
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

describe("the answer to a critical action", () => {
  test("takes approve or reject (with its comment), and refuses a kind that belongs to another request", () => {
    const spec = criticalActionDecisionSpec();
    const request = parseCriticalActionRequest({
      whatItDoes: "w",
      impact: "i",
      rationale: "r",
      recommendation: { verdict: "approve", reason: "safe" },
    });
    expect(spec.decision({ decision: "approve", decidedBy: "ana" }, request)).toMatchObject({
      decision: "approve",
    });
    expect(() => spec.decision({ decision: "reject", decidedBy: "ana" }, request)).toThrow(
      /comment/,
    );
    expect(() =>
      spec.decision({ decision: "choose", decidedBy: "ana", selection: ["a"] }, request),
    ).toThrow(/not "choose"/);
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

describe("changing the version a run is pinned to", () => {
  interface Input {
    rules: string;
  }
  const writer = agentStage({
    name: "write",
    system: "Write.",
    input: {
      schema: (value) => value,
      build: ({ state }) => ({ rules: (state.input as Input).rules }),
    },
    output: { schema: (value) => value },
  });
  const publish = actionStage({
    name: "publish",
    requires: "review",
    perform: async () => ({ action: "publish", result: {} }),
  });
  const makeEngine = (autoAdvance = true) => {
    const provider = createFakeProvider();
    provider.script({ ok: 1 }, { ok: 2 });
    const store = createMemoryEventStore();
    const engine = createWorkflowEngine<Input>({
      workflow: defineWorkflow<Input>({ key: "w", stages: [writer, gate, publish] }),
      store,
      provider,
      autoAdvance,
    });
    return { engine, provider, store };
  };

  test("a run waiting at a gate takes the new input and version, logs who asked, and the next stage sees it", async () => {
    const { engine } = makeEngine();
    const waiting = await engine.start({ runId: "r", input: { rules: "v1" }, version: "v1" });
    expect(waiting.status).toBe("waiting_gate");
    const changed = await engine.changeVersion("r", {
      version: "v2",
      by: "ana",
      inputPatch: { rules: "v2" },
    });
    expect(changed.version).toBe("v2");
    expect(changed.input).toEqual({ rules: "v2" });
    const { events, state } = await engine.getView("r");
    expect(events.at(-1)).toMatchObject({
      type: "version_changed",
      from: "v1",
      to: "v2",
      by: "ana",
    });
    expect(state.version).toBe("v2");
  });

  test("a run with a step in flight or already finished refuses, and says to wait or why", async () => {
    const { engine } = makeEngine(false);
    await engine.start({ runId: "r", input: { rules: "v1" }, version: "v1" });
    await expect(
      engine.changeVersion("r", { version: "v2", by: "ana", inputPatch: { rules: "v2" } }),
    ).rejects.toThrow(VersionChangeNotAllowedError);
    const { engine: finished } = makeEngine();
    await finished.start({ runId: "d", input: { rules: "v1" }, version: "v1" });
    await finished.decide("d", "review", { decision: "approve", decidedBy: "x" });
    await expect(finished.changeVersion("d", { version: "v2", by: "ana" })).rejects.toThrow(/done/);
  });

  test("the reducer alone refuses a change while the run is running, whoever writes it", async () => {
    const { engine } = makeEngine(false);
    await engine.start({ runId: "r", input: { rules: "v1" }, version: "v1" });
    const { state, events } = await engine.getView("r");
    expect(state.status).toBe("running");
    expect(() =>
      applyEvent(engine.workflow, state, {
        type: "version_changed",
        runId: "r",
        seq: events.length + 1,
        at: new Date().toISOString(),
        from: "v1",
        to: "v2",
        by: "ana",
      }),
    ).toThrow(VersionChangeNotAllowedError);
  });

  test("an input that no longer parses is refused before anything is written", async () => {
    const provider = createFakeProvider();
    provider.script({ ok: 1 });
    const engine = createWorkflowEngine<Input>({
      workflow: defineWorkflow<Input>({
        key: "w",
        stages: [writer, gate],
        input: (value) => {
          if (typeof (value as Input).rules !== "string") throw new Error("rules must be text");
          return value as Input;
        },
      }),
      store: createMemoryEventStore(),
      provider,
    });
    await engine.start({ runId: "r", input: { rules: "v1" }, version: "v1" });
    await expect(
      engine.changeVersion("r", { version: "v2", by: "ana", inputPatch: { rules: 7 } }),
    ).rejects.toThrow(/rules must be text/);
    expect((await engine.getView("r")).state.version).toBe("v1");
  });

  test("the reducer refuses a change whose `from` is not the run's current version", async () => {
    const { engine } = makeEngine();
    await engine.start({ runId: "r", input: { rules: "v1" }, version: "v1" });
    const { state, events } = await engine.getView("r");
    expect(() =>
      applyEvent(engine.workflow, state, {
        type: "version_changed",
        runId: "r",
        seq: events.length + 1,
        at: new Date().toISOString(),
        from: "other",
        to: "v2",
        by: "ana",
      }),
    ).toThrow(InvariantError);
  });
});

describe("the owner of a run", () => {
  const makeState = async (finish: "waiting" | "done" | "discarded" | "running") => {
    const provider = createFakeProvider();
    provider.script({ ok: 1 });
    const engine = createWorkflowEngine({
      workflow: defineWorkflow({
        key: "w",
        stages: [
          agent,
          gateStage({
            name: "review",
            decisions: { approve: { to: "continue" }, reject: { discard: true } },
          }),
          actionStage({
            name: "publish",
            requires: "review",
            perform: async () => ({ action: "publish", result: {} }),
          }),
        ],
      }),
      store: createMemoryEventStore(),
      provider,
      autoAdvance: finish !== "running",
    });
    await engine.start({ runId: "r", input: {} });
    if (finish === "done")
      await engine.decide("r", "review", { decision: "approve", decidedBy: "x" });
    if (finish === "discarded")
      await engine.decide("r", "review", { decision: "reject", decidedBy: "x", comment: "no" });
    return engine;
  };
  const ownerEvent = (seq: number, from: string | null, to: string | null) =>
    ({
      type: "owner_changed",
      runId: "r",
      seq,
      at: new Date().toISOString(),
      from,
      to,
      by: "ana",
    }) as const;

  for (const status of ["running", "waiting", "done", "discarded"] as const) {
    test(`an owner_changed is accepted while the run is ${status} and touches nothing but the owner`, async () => {
      const engine = await makeState(status);
      const { state, events } = await engine.getView("r");
      const next = applyEvent(engine.workflow, state, ownerEvent(events.length + 1, null, "bia"));
      expect(next.owner).toBe("bia");
      expect({ ...next, owner: state.owner, lastSeq: 0 }).toEqual({ ...state, lastSeq: 0 });
      const back = applyEvent(engine.workflow, next, ownerEvent(events.length + 2, "bia", null));
      expect(back.owner).toBeNull();
    });
  }

  test("the owner shows in the run list and in the view", async () => {
    const engine = await makeState("waiting");
    await engine.assign("r", { to: "ana", by: "ana" });
    expect((await engine.listRuns()).map((run) => run.owner)).toEqual(["ana"]);
    expect((await engine.getView("r")).state.owner).toBe("ana");
  });

  test("an owner_changed whose `from` is not the current owner is refused", async () => {
    const engine = await makeState("waiting");
    const { state, events } = await engine.getView("r");
    expect(() =>
      applyEvent(engine.workflow, state, ownerEvent(events.length + 1, "someone", "bia")),
    ).toThrow(InvariantError);
  });
});

describe("an agent stage can skip forward, by a jump declared in advance and written in the log", () => {
  const passthrough = (value: unknown) => value as { isQuick?: boolean };
  const step = (name: string) =>
    agentStage({
      name,
      system: "Work.",
      input: { schema: (value) => value, build: () => ({}) },
      output: { schema: passthrough },
    });
  const publish = (requires: string) =>
    actionStage({
      name: "publish",
      requires,
      perform: async () => ({ action: "publish", result: {} }),
    });
  const approveOnly = (name: string, reviews?: string) =>
    gateStage({
      name,
      ...(reviews ? { reviews } : {}),
      decisions: { approve: { to: "continue" } },
    });
  const skipping = (to: string) =>
    agentStage({
      name: "triage",
      system: "Work.",
      input: { schema: (value) => value, build: () => ({}) },
      output: { schema: passthrough },
      skip: { to, when: (output) => output.isQuick === true },
    });
  const flow = defineWorkflow({
    key: "w",
    stages: [
      skipping("reply"),
      step("patch"),
      approveOnly("patch_gate", "patch"),
      publish("patch_gate"),
      step("reply"),
      approveOnly("reply_gate", "reply"),
    ],
  });
  const engineFor = (isQuick: boolean, workflow = flow) => {
    const store = createMemoryEventStore();
    const engine = createWorkflowEngine({
      workflow,
      store,
      provider: createFakeProvider({ respond: () => ({ isQuick }) }),
    });
    return { engine, store };
  };
  const stagesOf = async (store: ReturnType<typeof createMemoryEventStore>) =>
    (await store.load("r1")).flatMap((event) =>
      event.type === "stage_started" ? [event.stage] : [],
    );

  test("when it says so the stages in between never run, and the gate after the target still waits", async () => {
    const { engine, store } = engineFor(true);
    const state = await engine.start({ runId: "r1", input: {} });

    expect(await stagesOf(store)).toEqual(["triage", "reply"]);
    expect(state.status).toBe("waiting_gate");
    expect(state.currentStage).toBe("reply_gate");
    const completed = (await store.load("r1")).find((event) => event.type === "stage_completed");
    expect(completed).toMatchObject({ stage: "triage", skippedTo: "reply" });
  });

  test("when it does not, the run goes through every stage as declared", async () => {
    const { engine, store } = engineFor(false);
    const state = await engine.start({ runId: "r1", input: {} });

    expect(state.currentStage).toBe("patch_gate");
    const completed = (await store.load("r1")).find((event) => event.type === "stage_completed");
    expect(completed).not.toHaveProperty("skippedTo");
  });

  test("replay follows the log, never the condition of the deployed code", async () => {
    const { engine, store } = engineFor(false);
    await engine.start({ runId: "r1", input: {} });
    const rewritten = defineWorkflow({
      key: "w",
      stages: [
        agentStage({
          name: "triage",
          system: "Work.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: passthrough },
          skip: { to: "reply", when: () => true },
        }),
        ...flow.stages.slice(1, -1),
      ],
    });
    const later = createWorkflowEngine({
      workflow: rewritten,
      store,
      provider: createFakeProvider({ respond: () => ({}) }),
    });

    expect((await later.getView("r1")).state.currentStage).toBe("patch_gate");
  });

  test("a logged jump the workflow does not declare is refused", async () => {
    const { engine, store } = engineFor(true);
    await engine.start({ runId: "r1", input: {} });
    const [started, running, , completed] = await store.load("r1");
    let state = applyEvent(flow, null, started!);
    state = applyEvent(flow, state, running!);

    for (const forged of [
      { ...completed!, seq: 3, skippedTo: "publish" },
      { ...completed!, seq: 3, skippedTo: "reply_gate" },
    ])
      expect(() => applyEvent(flow, state, forged as never)).toThrow(InvariantError);
  });

  test("a condition that throws fails the attempt instead of picking a path", async () => {
    const broken = defineWorkflow({
      key: "w",
      stages: [
        agentStage({
          name: "triage",
          system: "Work.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: passthrough },
          skip: {
            to: "reply",
            when: () => {
              throw new Error("no rules");
            },
          },
        }),
        step("patch"),
        step("reply"),
      ],
    });
    const { engine } = engineFor(true, broken);
    const state = await engine.start({ runId: "r1", input: {} });

    expect(state.status).toBe("needs_intervention");
    expect(state.currentStage).toBe("triage");
    expect(state.intervention?.reason).toContain("no rules");
  });

  test("a jump may land on the gate that reviews work which ran, and the gate still waits", async () => {
    const shortcut = defineWorkflow({
      key: "w",
      stages: [
        skipping("patch_gate"),
        step("preview"),
        approveOnly("patch_gate", "triage"),
        publish("patch_gate"),
      ],
    });
    const { engine, store } = engineFor(true, shortcut);
    const state = await engine.start({ runId: "r1", input: {} });

    expect(await stagesOf(store)).toEqual(["triage"]);
    expect(state.status).toBe("waiting_gate");
    expect(state.currentStage).toBe("patch_gate");
  });

  test("the declaration refuses a jump backwards, to an action, to the gate of skipped work, or over a gate still needed", () => {
    const declare = (to: string, stages = flow.stages.slice(1, -1)) =>
      defineWorkflow({ key: "w", stages: [skipping(to), ...stages] });
    for (const to of ["triage", "patch", "patch_gate", "publish", "reply_gate", "done", "missing"])
      expect(() => declare(to)).toThrow(WorkflowDeclarationError);
    // The action after the target would run behind a gate the jump passed over.
    expect(() =>
      declare("reply", [
        step("patch"),
        approveOnly("patch_gate", "patch"),
        step("reply"),
        publish("patch_gate"),
      ]),
    ).toThrow(/gate/);
    // A gate after the target cannot review work that was never produced.
    expect(() =>
      declare("reply", [step("patch"), step("reply"), approveOnly("reply_gate", "patch")]),
    ).toThrow(/review/);
  });
});
