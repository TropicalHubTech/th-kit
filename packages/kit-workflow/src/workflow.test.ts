import { describe, expect, test } from "bun:test";
import {
  ActionNotPerformedError,
  actionStage,
  agentStage,
  applyEvent,
  createWorkflowEngine,
  criticalActionDecisionSpec,
  criticalActionGate,
  defineWorkflow,
  gateStage,
  InvariantError,
  parseChoiceDecision,
  parseChoiceRequest,
  parseCriticalActionRequest,
  reduceEvents,
  VersionChangeNotAllowedError,
  WorkflowDeclarationError,
} from "./index.ts";
import {
  createFakeProvider,
  createMemoryLedger,
  createPricing,
  FALLBACK_PRICE,
  type AiProvider,
} from "@tropicalhub/kit-ai";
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

describe("a gate that sends the run back on its own keeps the rework limit", () => {
  const sentBack = async (maxReworkRounds?: Record<string, number>) => {
    let calls = 0;
    const workflow = defineWorkflow({
      key: "w",
      stages: [
        agentStage({
          name: "draft",
          system: "Work.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: (value) => value },
        }),
        gateStage({
          name: "review",
          decisions: { approve: { to: "continue" } },
          request: {
            schema: (value) => value,
            build: () => ({ recommendation: { verdict: "rework", reason: "not yet" } }),
          },
          requireRecommendation: true,
          onNotRecommended: { goto: "draft" },
        }),
      ],
      policy: { maxStageAttempts: 3, ...(maxReworkRounds ? { maxReworkRounds } : {}) },
    });
    const engine = createWorkflowEngine({
      workflow,
      store: createMemoryEventStore(),
      provider: createFakeProvider({
        respond: () => {
          calls++;
          return {};
        },
      }),
    });
    return { state: await engine.start({ runId: "r1", input: {} }), calls };
  };

  test("past the limit the run goes to a person instead of paying for another attempt", async () => {
    const { state, calls } = await sentBack({ review: 1 });

    expect(state.status).toBe("needs_intervention");
    expect(state.intervention).toMatchObject({ stage: "draft", cause: "rework_limit" });
    expect(calls).toBe(2);
  });

  test("with no limit declared it is bounded by the attempts, as nobody is deciding", async () => {
    const { state, calls } = await sentBack();

    expect(state.intervention).toMatchObject({ stage: "draft", cause: "rework_limit" });
    expect(calls).toBe(4);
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

describe("what a signal and a rework may and may not repeat", () => {
  const passthrough = { schema: (value: unknown) => value };
  const agentOf = (name: string) =>
    agentStage({
      name,
      system: "Write.",
      input: {
        schema: (value) => value,
        build: ({ context }) => ({ replies: context.map((entry) => entry.payload) }),
      },
      output: passthrough,
    });
  const review = (name: string, decisions: Parameters<typeof gateStage>[0]["decisions"]) =>
    gateStage({ name, decisions });
  const approveBy = { decision: "approve", decidedBy: "ana" } as const;

  test("a signal reopening the draft while a later stage runs discards that stage's result and keeps its cost", async () => {
    const store = createMemoryEventStore();
    const workflow = defineWorkflow({
      key: "redraft",
      stages: [
        agentOf("draft"),
        agentOf("polish"),
        review("send", { approve: { to: "continue" } }),
      ],
      signals: {
        replied: {
          payload: (value) => value,
          rules: [{ effects: [{ attach: true }, { reopen: "draft" }] }],
        },
      },
    });
    let during: (() => Promise<unknown>) | undefined;
    const provider = createFakeProvider({ respond: () => ({ text: "ok" }) });
    const complete = provider.complete.bind(provider);
    const engineOn = (source: typeof provider) =>
      createWorkflowEngine({ workflow, store, provider: source, autoAdvance: false });
    const other = engineOn(provider);
    const engine = engineOn({
      ...provider,
      complete: async (request, options) => {
        const run = request.schemaName === "polish" ? during : undefined;
        if (run) {
          during = undefined;
          await run();
        }
        return complete(request, options);
      },
    });
    await engine.start({ runId: "r", input: {} });
    await engine.step("r");
    during = () => other.signal("r", { name: "replied", key: "1", payload: "wait" });
    const state = await engine.step("r");
    expect(state.currentStage).toBe("draft");
    expect(state.outputs).toEqual({});
    expect(state.cost.calls).toBe(2);
    const done = await engine.advance("r");
    expect(done.status).toBe("waiting_gate");
    expect(provider.calls.map((call) => call.schemaName)).toEqual([
      "draft",
      "polish",
      "draft",
      "polish",
    ]);
  });

  test("a completed action that a rework runs again gets a new idempotency key", async () => {
    const keys: string[] = [];
    const workflow = defineWorkflow({
      key: "rework",
      stages: [
        review("ok", { approve: { to: "continue" } }),
        agentOf("draft"),
        actionStage({
          name: "send",
          requires: "ok",
          perform: async ({ idempotencyKey }) => {
            keys.push(idempotencyKey);
            return { action: "send", result: { id: "same" } };
          },
        }),
        review("close", {
          approve: { to: "continue" },
          again: { goto: "draft", clear: ["draft"] },
        }),
      ],
    });
    const engine = createWorkflowEngine({
      workflow,
      store: createMemoryEventStore(),
      provider: createFakeProvider(),
    });
    await engine.start({ runId: "r", input: {} });
    await engine.decide("r", "ok", approveBy);
    const state = await engine.decide("r", "close", { decision: "again", decidedBy: "ana" });
    expect(state.currentStage).toBe("close");
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  test("an action whose result is logged is not prechecked again, so its own effect cannot block it", async () => {
    let sent = 0;
    const store = createMemoryEventStore();
    const workflow = defineWorkflow({
      key: "precheck",
      stages: [
        review("ok", { approve: { to: "continue" } }),
        actionStage({
          name: "send",
          requires: "ok",
          precheck: () => (sent > 0 ? [{ rule: "already_sent", detail: "Already sent." }] : []),
          perform: async () => {
            sent++;
            return { action: "send", result: {} };
          },
        }),
      ],
    });
    let failCompletion = true;
    const engine = createWorkflowEngine({
      workflow,
      store: {
        load: store.load,
        listRunIds: store.listRunIds,
        append: async (runId, last, payloads) => {
          if (failCompletion && payloads[0]?.type === "stage_completed") {
            failCompletion = false;
            throw new Error("the database went away");
          }
          return store.append(runId, last, payloads);
        },
      },
    });
    await engine.start({ runId: "r", input: {} });
    await expect(engine.decide("r", "ok", approveBy)).rejects.toThrow(/database went away/);
    const state = await engine.resume("r", { by: "ops" });
    expect(state.status).toBe("done");
    expect(sent).toBe(1);
  });

  test("a copy of a held signal is written when it now asks to go further back or brings something to attach", async () => {
    const later = [
      { effects: [{ reopen: "draft" }], target: "draft", attached: 0 },
      { effects: [{ attach: true }, { reopen: "polish" }], target: "polish", attached: 1 },
    ] as const;
    for (const { effects, target, attached } of later) {
      const workflow = defineWorkflow({
        key: "deeper",
        stages: [
          agentOf("draft"),
          agentOf("polish"),
          review("ok", { approve: { to: "continue" } }),
          actionStage({
            name: "send",
            requires: "ok",
            perform: async (): Promise<{ action: string; result: Record<string, unknown> }> => {
              await other.signal("r", { name: "undo", key: "1", payload: {} });
              throw new Error("the send got no answer");
            },
            autoRetry: false,
          }),
        ],
        signals: {
          undo: {
            payload: (value) => value,
            collapseHeldCopies: true,
            rules: [
              { when: { statuses: ["running"] }, effects: [{ reopen: "polish" }] },
              { effects },
            ],
          },
        },
      });
      const store = createMemoryEventStore();
      const provider = createFakeProvider();
      const engine = createWorkflowEngine({ workflow, store, provider });
      // A second process: the first one holds its own lock while the action runs.
      const other = createWorkflowEngine({ workflow, store, provider, autoAdvance: false });
      await engine.start({ runId: "r", input: {} });
      const paused = await engine.decide("r", "ok", approveBy);
      expect(paused.heldRewind?.stage).toBe("polish");
      const copy = await engine.signal("r", { name: "undo", key: "2", payload: {} });
      expect(copy.duplicate).toBe(false);
      expect(copy.state.heldRewind?.stage).toBe(target);
      expect(copy.state.context).toHaveLength(attached);
    }
  });

  test("without automatic retry, a reopen held during a call that did nothing never performs again by itself", async () => {
    let performs = 0;
    const workflow = defineWorkflow({
      key: "refused",
      stages: [
        review("ok", { approve: { to: "continue" } }),
        agentOf("polish"),
        actionStage({
          name: "send",
          requires: "ok",
          autoRetry: false,
          perform: async (): Promise<{ action: string; result: Record<string, unknown> }> => {
            if (++performs > 1) return { action: "send", result: {} };
            await other.signal("r", { name: "undo", key: "1", payload: {} });
            throw new ActionNotPerformedError("refused");
          },
        }),
      ],
      signals: {
        undo: { payload: (value) => value, rules: [{ effects: [{ reopen: "polish" }] }] },
      },
    });
    const store = createMemoryEventStore();
    const provider = createFakeProvider({ respond: () => ({ content: "{}" }) });
    const engine = createWorkflowEngine({ workflow, store, provider });
    const other = createWorkflowEngine({ workflow, store, provider, autoAdvance: false });
    await engine.start({ runId: "r", input: {} });
    const paused = await engine.decide("r", "ok", approveBy);
    expect(paused).toMatchObject({ status: "needs_intervention", currentStage: "polish" });
    expect(performs).toBe(1);
    expect((await engine.resume("r", { by: "ops" })).status).toBe("done");
    expect(performs).toBe(2);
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

  test("a logged jump backwards, to an action or to the gate of skipped work is refused", async () => {
    const { engine, store } = engineFor(true);
    await engine.start({ runId: "r1", input: {} });
    const [started, running, , completed] = await store.load("r1");
    let state = applyEvent(flow, null, started!);
    state = applyEvent(flow, state, running!);

    for (const forged of [
      { ...completed!, seq: 3, skippedTo: "publish" },
      { ...completed!, seq: 3, skippedTo: "reply_gate" },
      { ...completed!, seq: 3, skippedTo: "triage" },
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

    const approved = await engine.decide("r1", "patch_gate", {
      decision: "approve",
      decidedBy: "ana",
    });
    expect(approved.status).toBe("done");
    expect(await stagesOf(store)).toEqual(["triage", "publish"]);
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

  test("the declaration refuses a jump over a gate or action that guards work which is not skipped", () => {
    const refused = (...stages: Parameters<typeof defineWorkflow>[0]["stages"]) =>
      expect(() => defineWorkflow({ key: "w", stages })).toThrow(/requires or reviews/);
    const end = step("end");
    // The review of the very output the jump is decided from, or of earlier work.
    refused(skipping("reply"), approveOnly("triage_gate", "triage"), step("reply"), end);
    refused(
      step("draft"),
      skipping("reply"),
      approveOnly("draft_gate", "draft"),
      step("reply"),
      end,
    );
    // A gate that names no work guards the run itself.
    refused(skipping("reply"), step("patch"), approveOnly("sign_off"), step("reply"), end);
    refused(
      skipping("reply"),
      criticalActionGate({
        name: "critical",
        build: () => ({}) as never,
        onReject: { discard: true },
        onNotRecommended: { discard: true },
      }),
      step("reply"),
      end,
    );
    // An action already approved by a person is not the model's to call off.
    refused(
      step("draft"),
      approveOnly("draft_gate", "draft"),
      skipping("reply"),
      publish("draft_gate"),
      step("reply"),
      end,
    );
  });

  const reworkable = (to: string) =>
    gateStage({
      name: "reply_gate",
      reviews: "reply",
      decisions: {
        approve: { to: "continue" },
        redo: { goto: to, clear: [to, "reply"] },
      },
    });

  test("the declaration refuses a way back into the middle of the jumped stages", () => {
    const stages = (backTo: string) => [
      skipping("reply"),
      step("patch"),
      approveOnly("patch_gate", "patch"),
      step("verify"),
      publish("patch_gate"),
      step("reply"),
      reworkable(backTo),
    ];
    expect(() => defineWorkflow({ key: "w", stages: stages("verify") })).toThrow(/halfway/);
    expect(() =>
      defineWorkflow({
        key: "w",
        stages: stages("patch"),
        signals: { again: { payload: passthrough, rules: [{ effects: [{ reopen: "verify" }] }] } },
      }),
    ).toThrow(/halfway/);
    // The first jumped stage, the stage that jumps and the target are all whole entries.
    for (const to of ["patch", "triage", "reply"])
      expect(() => defineWorkflow({ key: "w", stages: stages(to) })).not.toThrow();
    // A gate between the two only runs when the stages before it did, so it may send back among them.
    expect(() =>
      defineWorkflow({
        key: "w",
        stages: [
          skipping("reply"),
          step("patch"),
          step("verify"),
          gateStage({
            name: "verify_gate",
            reviews: "verify",
            decisions: { approve: { to: "continue" }, redo: { goto: "verify" } },
          }),
          step("reply"),
        ],
      }),
    ).not.toThrow();
  });

  test("after a jump, a way back into the first jumped stage runs gates and action as declared", async () => {
    let published = 0;
    const workflow = defineWorkflow({
      key: "w",
      stages: [
        skipping("reply"),
        step("patch"),
        approveOnly("patch_gate", "patch"),
        actionStage({
          name: "publish",
          requires: "patch_gate",
          perform: async () => ({ action: "publish", result: { n: ++published } }),
        }),
        step("reply"),
        reworkable("patch"),
        step("end"),
      ],
    });
    const { engine } = engineFor(true, workflow);
    await engine.start({ runId: "r1", input: {} });

    const atPatch = await engine.decide("r1", "reply_gate", { decision: "redo", decidedBy: "ana" });
    expect(atPatch.currentStage).toBe("patch_gate");
    await engine.decide("r1", "patch_gate", { decision: "approve", decidedBy: "ana" });
    expect(published).toBe(1);
    const done = await engine.decide("r1", "reply_gate", { decision: "approve", decidedBy: "ana" });
    expect(done.status).toBe("done");
    expect(published).toBe(1);
  });

  const withTriage = (extra: Partial<Parameters<typeof agentStage>[0]>) =>
    defineWorkflow({
      key: "w",
      stages: [
        agentStage({
          name: "triage",
          system: "Work.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: passthrough },
          ...extra,
        }),
        step("patch"),
        step("reply"),
      ],
    });

  test("the condition reads the output the model gave, before enrich rewrites it", async () => {
    const workflow = withTriage({
      enrich: async (output) => ({ output: { wrapped: output } }),
      skip: { to: "reply", when: (output) => (output as { isQuick?: boolean }).isQuick === true },
    });
    const { engine, store } = engineFor(true, workflow);
    const state = await engine.start({ runId: "r1", input: {} });

    expect(await stagesOf(store)).toEqual(["triage", "reply"]);
    expect(state.outputs.triage).toEqual({ wrapped: { isQuick: true } });
  });

  test("a condition that fails leaves no side effect behind and pays for one call only", async () => {
    for (const when of [
      () => {
        throw new Error("no rules");
      },
      // A promise is truthy: taken as an answer it would jump whatever it resolves to.
      (async () => false) as unknown as () => boolean,
      // A condition that forgot to answer must not read as "no".
      (() => undefined) as unknown as () => boolean,
    ]) {
      let enriched = 0;
      const workflow = withTriage({
        enrich: async (output) => {
          enriched += 1;
          return { output, action: { action: "open_pr", result: {} } };
        },
        skip: { to: "reply", when },
      });
      const { engine, store } = engineFor(true, workflow);
      const state = await engine.start({ runId: "r1", input: {} });

      expect(state.status).toBe("needs_intervention");
      expect(state.currentStage).toBe("triage");
      expect(enriched).toBe(0);
      expect(state.cost.calls).toBe(1);
      expect(await stagesOf(store)).toEqual(["triage"]);
    }
  });

  const hasNoCode = (output: unknown) => (output as { hasCode: boolean }).hasCode === false;

  test("whenEnriched jumps on a value only enrich knows, and replay never asks it again", async () => {
    for (const hasCode of [false, true]) {
      const workflow = withTriage({
        enrich: async () => ({ output: { hasCode } }),
        skip: { to: "reply", whenEnriched: hasNoCode },
      });
      const { engine, store } = engineFor(true, workflow);
      const live = await engine.start({ runId: "r1", input: {} });
      expect(await stagesOf(store)).toEqual(
        hasCode ? ["triage", "patch", "reply"] : ["triage", "reply"],
      );
      if (hasCode) continue;

      const rewritten = withTriage({
        skip: {
          to: "reply",
          whenEnriched: () => {
            throw new Error("asked again");
          },
        },
      });
      expect(reduceEvents(rewritten, await store.load("r1"))).toEqual(live);
    }
  });

  test("whenEnriched that fails keeps what enrich did, on record only, and pays for one call", async () => {
    let enriched = 0;
    const workflow = withTriage({
      enrich: async (output) => {
        enriched += 1;
        return { output, action: { action: "open_pr", result: { number: 1 } } };
      },
      // A condition that forgot to answer must not read as "no".
      skip: { to: "reply", whenEnriched: (() => undefined) as unknown as () => boolean },
    });
    const { engine, store } = engineFor(true, workflow);
    const state = await engine.start({ runId: "r1", input: {} });

    expect(state.status).toBe("needs_intervention");
    expect(state.cost.calls).toBe(1);
    // Whoever resumes is told first that running again repeats an action that is already out there.
    expect(state.intervention).toMatchObject({ cause: "not_retryable" });
    expect(state.intervention?.reason).toContain('"open_pr" ran');
    expect(await store.load("r1")).toContainEqual(
      expect.objectContaining({ type: "action_executed", action: "open_pr", isLate: true }),
    );
    // Were the effect standing, the next failure would complete the stage with it as the output.
    const resumed = await engine.resume("r1", { by: "ana" });

    expect(enriched).toBe(2);
    expect(resumed.status).toBe("needs_intervention");
    expect(resumed.outputs).toEqual({});
  });

  test("a skip declares exactly one predicate", () => {
    const never = () => false;
    for (const skip of [{ to: "reply" }, { to: "reply", when: never, whenEnriched: never }])
      expect(() => withTriage({ skip: skip as { to: string; when: () => boolean } })).toThrow(
        /not both/,
      );
  });

  test("a recorded jump keeps replaying after the declaration drops or retargets it", async () => {
    const stages = (skip?: { to: string; when: () => boolean }) => [
      agentStage({
        name: "triage",
        system: "Work.",
        input: { schema: (value) => value, build: () => ({}) },
        output: { schema: passthrough },
        ...(skip ? { skip } : {}),
      }),
      step("patch"),
      step("reply"),
      approveOnly("reply_gate", "reply"),
      step("end"),
    ];
    const { engine, store } = engineFor(
      true,
      defineWorkflow({ key: "w", stages: stages({ to: "reply", when: () => true }) }),
    );
    await engine.start({ runId: "r1", input: {} });
    await engine.decide("r1", "reply_gate", { decision: "approve", decidedBy: "ana" });

    for (const skip of [undefined, { to: "end", when: () => true }]) {
      const later = createWorkflowEngine({
        workflow: defineWorkflow({ key: "w", stages: stages(skip) }),
        store,
        provider: createFakeProvider({ respond: () => ({}) }),
      });
      expect((await later.getView("r1")).state.status).toBe("done");
      expect((await later.listRuns()).map((run) => run.status)).toEqual(["done"]);
    }
  });

  test("a jump clears what an earlier pass left in the jumped stages, and keeps what an action did", async () => {
    let pass = 0;
    const workflow = defineWorkflow({
      key: "w",
      stages: [
        agentStage({
          name: "triage",
          system: "Work.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: passthrough },
          skip: { to: "reply", when: () => ++pass > 1 },
        }),
        step("patch"),
        approveOnly("patch_gate", "patch"),
        publish("patch_gate"),
        step("reply"),
        gateStage({
          name: "reply_gate",
          reviews: "reply",
          decisions: {
            approve: { to: "continue" },
            again: { goto: "triage", clear: ["triage", "reply"] },
          },
        }),
      ],
    });
    const { engine } = engineFor(true, workflow);
    await engine.start({ runId: "r1", input: {} });
    await engine.decide("r1", "patch_gate", { decision: "approve", decidedBy: "ana" });
    const state = await engine.decide("r1", "reply_gate", { decision: "again", decidedBy: "ana" });

    expect(state.currentStage).toBe("reply_gate");
    expect(Object.keys(state.outputs).sort()).toEqual(["publish", "reply", "triage"]);
    expect(state.approvals).toEqual({});
    expect(state.approved).toEqual({});
  });

  test("a run stuck at the target resumes there", async () => {
    let fails = true;
    const workflow = defineWorkflow({
      key: "w",
      stages: [
        skipping("reply"),
        step("patch"),
        agentStage({
          name: "reply",
          system: "Work.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: passthrough },
          checks: () => (fails ? [{ rule: "x", detail: "x" }] : []),
        }),
        approveOnly("reply_gate", "reply"),
      ],
    });
    const { engine, store } = engineFor(true, workflow);
    const stuck = await engine.start({ runId: "r1", input: {} });
    expect([stuck.status, stuck.currentStage]).toEqual(["needs_intervention", "reply"]);
    fails = false;
    const resumed = await engine.resume("r1", { by: "ana" });

    expect(resumed.currentStage).toBe("reply_gate");
    expect(await stagesOf(store)).not.toContain("patch");
  });

  test("a stage that asked a question first still jumps once it answers", async () => {
    let calls = 0;
    const workflow = withTriage({
      outcomes: { needsDecision: criticalActionDecisionSpec() },
      skip: { to: "reply", when: (output) => (output as { isQuick?: boolean }).isQuick === true },
    });
    const store = createMemoryEventStore();
    const engine = createWorkflowEngine({
      workflow,
      store,
      provider: createFakeProvider({
        respond: () =>
          calls++ === 0
            ? {
                outcome: "needs_decision",
                request: {
                  kind: "critical_action",
                  whatItDoes: "a",
                  impact: "b",
                  rationale: "c",
                  recommendation: { verdict: "approve", reason: "r" },
                },
              }
            : { outcome: "resolved", output: { isQuick: true } },
      }),
    });
    const asked = await engine.start({ runId: "r1", input: {} });
    expect(asked.status).toBe("waiting_decision");
    await engine.answer("r1", { decision: "approve", decidedBy: "ana" });

    expect(await stagesOf(store)).toEqual(["triage", "triage", "reply"]);
  });

  test("a budget pause at the target resumes without going back over the jump", async () => {
    const store = createMemoryEventStore();
    const engine = createWorkflowEngine({
      workflow: withTriage({ model: "paid", skip: { to: "reply", when: () => true } }),
      store,
      provider: createFakeProvider({ respond: () => ({}) }),
      pricing: createPricing({ fallback: FALLBACK_PRICE }),
      policy: () => ({ maxStageAttempts: 3, budgets: { runUsdMicros: 1 } }),
    });
    const paused = await engine.start({ runId: "r1", input: {} });
    expect([paused.status, paused.currentStage]).toEqual(["paused_budget", "reply"]);
    const done = await engine.resume("r1", { by: "ana", extraBudgetUsdMicros: 1_000_000_000 });

    expect(done.status).toBe("done");
    expect(await stagesOf(store)).toEqual(["triage", "reply"]);
  });
});

test("a workflow that ends in a gate is done when the gate approves", async () => {
  const workflow = defineWorkflow({ key: "w", stages: [agent, gate] });
  const store = createMemoryEventStore();
  const engine = createWorkflowEngine({
    workflow,
    store,
    provider: createFakeProvider({ respond: () => ({}) }),
  });
  await engine.start({ runId: "r1", input: {} });
  const state = await engine.decide("r1", "review", { decision: "approve", decidedBy: "ana" });

  expect(state.status).toBe("done");
  expect((await engine.getView("r1")).state.status).toBe("done");
});

test("an approval that ends the run is final, one logged by 0.1.0 still lets a signal back", async () => {
  const workflow = defineWorkflow({
    key: "w",
    stages: [agent, gate],
    signals: {
      changed: { payload: (value) => value, rules: [{ effects: [{ reopen: "write" }] }] },
    },
  });
  const store = createMemoryEventStore();
  const engine = createWorkflowEngine({
    workflow,
    store,
    provider: createFakeProvider({ respond: () => ({}) }),
  });
  const approval = { decision: "approve", decidedBy: "ana" } as const;
  const changed = (key: string) => ({ name: "changed", key, payload: {} });

  await engine.start({ runId: "new", input: {} });
  await engine.decide("new", "review", approval);
  expect((await engine.signal("new", changed("k1"))).state.status).toBe("done");

  // What 0.1.0 wrote, and then stopped at: the approval without `endsRun`.
  const open = await engine.start({ runId: "old", input: {} });
  await store.append("old", open.lastSeq, [
    { type: "gate_decided", gate: "review", decision: approval },
  ]);
  expect((await engine.advance("old")).status).toBe("done");
  expect((await engine.signal("old", changed("k1"))).state).toMatchObject({
    status: "waiting_gate",
    currentStage: "review",
  });
  // Approved again, by this release: now it is over.
  await engine.decide("old", "review", approval);
  expect((await engine.signal("old", changed("k2"))).state.status).toBe("done");
});

test("a tool context that cannot be built pauses the run as an input error, with no cost left reserved", async () => {
  const price = { inputUsdMicrosPerMillionTokens: 1, outputUsdMicrosPerMillionTokens: 1 };
  const pricing = createPricing({ prices: { "vendor/priced": price } });
  const ledger = createMemoryLedger();
  const provider = createFakeProvider({ defaultModel: "vendor/priced" });
  const engine = createWorkflowEngine({
    workflow: defineWorkflow({
      key: "tenant",
      stages: [
        agentStage({
          name: "write",
          system: "Write.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: (value) => value },
          toolContext: () => {
            throw new Error("no tenant for this run");
          },
        }),
      ],
      ledger: {
        enabled: true,
        monthlyCeilingUsdMicros: 1_000_000,
        scopeCeilingUsdMicros: 1_000_000,
        subjectHourlyLimit: 100,
        subjectDailyLimit: 100,
      },
    }),
    store: createMemoryEventStore(),
    provider,
    pricing,
    ledger,
  });
  const state = await engine.start({ runId: "t1", input: {} });
  expect(state.status).toBe("needs_intervention");
  expect(state.intervention?.reason).toContain("no tenant for this run");
  expect(provider.calls).toHaveLength(0);
  expect(await ledger.monthSpentMicros("tenant")).toBe(0);
});

test("a ledger that could not be reached once does not stop the agent stages for good", async () => {
  const ledger = createMemoryLedger();
  let failures = 1;
  const engine = createWorkflowEngine({
    workflow: defineWorkflow({
      key: "flaky_ledger",
      stages: [
        agentStage({
          name: "write",
          system: "Write.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: (value) => value },
        }),
      ],
      ledger: {
        enabled: true,
        monthlyCeilingUsdMicros: 1_000_000,
        scopeCeilingUsdMicros: 1_000_000,
        subjectHourlyLimit: 100,
        subjectDailyLimit: 100,
      },
    }),
    store: createMemoryEventStore(),
    provider: createFakeProvider({ respond: () => ({}) }),
    ledger: {
      ...ledger,
      ensure: async (key, defaults) => {
        if (failures-- > 0) throw new Error("db down");
        await ledger.ensure(key, defaults);
      },
    },
  });
  await engine.start({ runId: "first", input: {} }).catch(() => null);
  expect((await engine.start({ runId: "second", input: {} })).status).toBe("done");
});

test("the reserved cost covers the whole request, the tools and the answer schema included", async () => {
  // A dollar per million tokens in, nothing out: the cost is the size of what was sent.
  const price = { inputUsdMicrosPerMillionTokens: 1_000_000, outputUsdMicrosPerMillionTokens: 0 };
  const ledger = createMemoryLedger();
  let reservedMicros = 0;
  const reserve: typeof ledger.reserve = (input) => {
    reservedMicros = input.estimatedMicros;
    return ledger.reserve(input);
  };
  const provider = createFakeProvider({ defaultModel: "vendor/priced", respond: () => ({}) });
  const engine = createWorkflowEngine({
    workflow: defineWorkflow({
      key: "sized",
      stages: [
        agentStage({
          name: "write",
          system: "Write.",
          input: { schema: (value) => value, build: () => ({}) },
          output: {
            schema: (value) => value,
            jsonSchema: { type: "object", description: "The answer. ".repeat(20_000) },
          },
          maxSteps: 1,
          tools: [
            {
              name: "find_item",
              description: "Finds an item. ".repeat(20_000),
              access: "public",
              inputSchema: { type: "object", additionalProperties: false },
              outputSchema: { type: "object" },
              execute: async () => ({}),
            },
          ],
        }),
      ],
      ledger: {
        enabled: true,
        monthlyCeilingUsdMicros: 100_000_000,
        scopeCeilingUsdMicros: 100_000_000,
        subjectHourlyLimit: 100,
        subjectDailyLimit: 100,
      },
    }),
    store: createMemoryEventStore(),
    provider,
    pricing: createPricing({ prices: { "vendor/priced": price } }),
    ledger: { ...ledger, reserve },
  });
  await engine.start({ runId: "s1", input: {} });
  const sent = provider.calls[0]!;
  const characters = [
    sent.system,
    ...sent.messages.map((message) => message.content),
    JSON.stringify(sent.tools),
    JSON.stringify(sent.schema),
  ].join("").length;
  expect(reservedMicros).toBeGreaterThanOrEqual(Math.ceil(characters / 3));
});

test("a tool of an agent stage is told when its provider stops waiting for it", async () => {
  const stopped = new AbortController();
  let given: AbortSignal | undefined;
  // A provider that runs the tool loop itself, as a subscription does.
  const provider: AiProvider = {
    defaultModel: "vendor/priced",
    async complete(_request, call) {
      const signals = { stop: stopped.signal, abandon: stopped.signal };
      await call?.toolHost?.run({ id: "c1", name: "find_item", input: {} }, 1, signals);
      return { content: "{}", model: "vendor/priced", inputTokens: 1, outputTokens: 1 };
    },
  };
  const engine = createWorkflowEngine({
    workflow: defineWorkflow({
      key: "stopping",
      stages: [
        agentStage({
          name: "write",
          system: "Write.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: (value) => value, jsonSchema: { type: "object" } },
          tools: [
            {
              name: "find_item",
              description: "Finds an item.",
              access: "public",
              inputSchema: { type: "object", additionalProperties: false },
              outputSchema: { type: "object" },
              execute: async (_input, _context, execution) => {
                given = execution?.signal;
                return {};
              },
            },
          ],
        }),
      ],
      ledger: {
        enabled: true,
        monthlyCeilingUsdMicros: 100_000_000,
        scopeCeilingUsdMicros: 100_000_000,
        subjectHourlyLimit: 100,
        subjectDailyLimit: 100,
      },
    }),
    store: createMemoryEventStore(),
    provider,
    pricing: createPricing({ fallback: FALLBACK_PRICE }),
    ledger: createMemoryLedger(),
  });
  await engine.start({ runId: "s1", input: {} });
  expect(given).toBe(stopped.signal);
});
