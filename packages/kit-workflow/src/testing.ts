import { describe, expect, test } from "bun:test";
import {
  AiProviderError,
  type AiProvider,
  createFakeProvider,
  createMemoryLedger,
  createPricing,
  type FakeProvider,
} from "@tropicalhub/kit-ai";
import { actionStage, agentStage, defineWorkflow, gateStage } from "./define.ts";
import { choiceDecisionSpec, criticalActionGate, messagePreviewGate } from "./requests.ts";
import { createWorkflowEngine, type WorkflowEngine } from "./engine.ts";
import {
  ApprovalRequiredError,
  BudgetStillExceededError,
  ActionNotPerformedError,
  ActionNotRetryableError,
  ConcurrencyError,
  DecisionAlreadyAnsweredError,
  DecisionInvalidError,
  DecisionNotAllowedError,
  DecisionNotOpenError,
  GateNotOpenError,
  HeldSignalError,
  InvariantError,
  NotResumableError,
  OwnerConflictError,
  RunAlreadyExistsError,
  RunNotFoundError,
  SignalInvalidError,
  UnknownSignalError,
} from "./errors.ts";
import { applyEvent, reduceEvents } from "./reducer.ts";
import { createMemoryTranscriptStore, type TranscriptStore } from "./transcript.ts";
import { appendValidated, createMemoryEventStore, type EventStore } from "./store.ts";
import type {
  EventPayload,
  Violation,
  Workflow,
  WorkflowEvent,
  WorkflowPolicy,
  WorkflowState,
} from "./types.ts";

export { createFakeProvider, createMemoryEventStore, createMemoryTranscriptStore };

// Conformance suites exported for stores and consumers. `runEventStoreConformance` checks the log contract of any EventStore;
// `runWorkflowConformance` checks the guarantees of the engine (order, approvals, pauses, isolation, budgets, retries,
// signals) on a reference workflow, over the store you give it. Consumers also run them in their own CI.

export interface StoreConformanceSetup {
  /** A store (empty or not: every test uses run ids of its own). Called once per test. */
  (): Promise<{ store: EventStore; cleanup?(): Promise<void> }>;
}

const uniqueRun = (label: string): string => `${label}-${crypto.randomUUID()}`;

const started = (
  extra: Partial<Extract<EventPayload, { type: "run_started" }>> = {},
): EventPayload => ({
  type: "run_started",
  workflow: "conformance",
  input: { topic: "t" },
  ...extra,
});

export function runEventStoreConformance(
  name: string,
  setup: StoreConformanceSetup,
  skip = false,
): void {
  const suite = skip ? describe.skip : describe;
  suite(`event store conformance: ${name}`, () => {
    async function withStore(body: (store: EventStore) => Promise<void>) {
      const { store, cleanup } = await setup();
      try {
        await body(store);
      } finally {
        await cleanup?.();
      }
    }

    test("appends in order, numbers events from 1 and loads them back unchanged", () =>
      withStore(async (store) => {
        const runId = uniqueRun("order");
        const first = await store.append(runId, 0, [started(), { type: "gate_opened", gate: "g" }]);
        expect(first.map((event) => event.seq)).toEqual([1, 2]);
        await store.append(runId, 2, [
          {
            type: "stage_completed",
            stage: "s",
            output: { nested: [1, { a: null }], text: "a\u00e7\u00e3o \u2713" },
          },
        ]);
        const loaded = await store.load(runId);
        expect(loaded.map((event) => event.seq)).toEqual([1, 2, 3]);
        expect(loaded.map((event) => event.type)).toEqual([
          "run_started",
          "gate_opened",
          "stage_completed",
        ]);
        expect(loaded[2]).toMatchObject({
          runId,
          output: { nested: [1, { a: null }], text: "a\u00e7\u00e3o \u2713" },
        });
        expect(typeof loaded[0]?.at).toBe("string");
        expect(Number.isNaN(Date.parse(loaded[0]?.at as string))).toBe(false);
      }));

    test("an unknown run loads empty, and runs are isolated from each other", () =>
      withStore(async (store) => {
        const one = uniqueRun("one");
        const two = uniqueRun("two");
        expect(await store.load(one)).toEqual([]);
        await store.append(one, 0, [started()]);
        await store.append(two, 0, [started(), { type: "gate_opened", gate: "g" }]);
        expect(await store.load(one)).toHaveLength(1);
        expect(await store.load(two)).toHaveLength(2);
        const ids = await store.listRunIds();
        expect(ids).toContain(one);
        expect(ids).toContain(two);
      }));

    test("a wrong expectedLastSeq writes nothing: behind (stale writer) and ahead (would leave a gap)", () =>
      withStore(async (store) => {
        const runId = uniqueRun("seq");
        await store.append(runId, 0, [started(), { type: "gate_opened", gate: "g" }]);
        await expect(
          store.append(runId, 1, [{ type: "gate_opened", gate: "x" }]),
        ).rejects.toBeInstanceOf(ConcurrencyError);
        await expect(
          store.append(runId, 5, [{ type: "gate_opened", gate: "x" }]),
        ).rejects.toBeInstanceOf(ConcurrencyError);
        await expect(store.append(runId, 0, [started()])).rejects.toBeInstanceOf(ConcurrencyError);
        const loaded = await store.load(runId);
        expect(loaded.map((event) => event.seq)).toEqual([1, 2]);
      }));

    test("concurrent writers racing for the same seq: exactly one wins, the log has no gap or duplicate", () =>
      withStore(async (store) => {
        const runId = uniqueRun("race");
        await store.append(runId, 0, [started()]);
        const attempts = await Promise.allSettled(
          Array.from({ length: 6 }, (_, index) =>
            store.append(runId, 1, [{ type: "gate_opened", gate: `g${index}` }]),
          ),
        );
        expect(attempts.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
        for (const outcome of attempts)
          if (outcome.status === "rejected")
            expect(outcome.reason).toBeInstanceOf(ConcurrencyError);
        expect((await store.load(runId)).map((event) => event.seq)).toEqual([1, 2]);
      }));

    test("a batch is atomic: all of its events or none", () =>
      withStore(async (store) => {
        const runId = uniqueRun("batch");
        await store.append(runId, 0, [started()]);
        await expect(
          store.append(runId, 0, [
            { type: "gate_opened", gate: "a" },
            { type: "gate_opened", gate: "b" },
          ]),
        ).rejects.toBeInstanceOf(ConcurrencyError);
        expect(await store.load(runId)).toHaveLength(1);
      }));

    test("returned events are copies: changing them never changes the log", () =>
      withStore(async (store) => {
        const runId = uniqueRun("copy");
        const written = await store.append(runId, 0, [started({ input: { list: [1] } })]);
        (written[0] as { type: string }).type = "tampered";
        const loaded = await store.load(runId);
        loaded.length = 0;
        const again = await store.load(runId);
        expect(again[0]?.type).toBe("run_started");
        ((again[0] as { input: { list: number[] } }).input.list as number[]).push(2);
        expect(((await store.load(runId))[0] as { input: { list: number[] } }).input.list).toEqual([
          1,
        ]);
      }));
  });
}

// ---- the reference workflow ----

interface RefInput {
  topic: string;
  /** What the author of the release request recommends. Default approve. */
  recommend?: "approve" | "reject";
}
interface RefEffects {
  published: string[];
  shipped: string[];
  /** Runs inside `publish` before it takes effect, with the key `perform` received: hold it, fail it or keep the key. */
  onPublish?: (idempotencyKey: string) => void | Promise<void>;
  /** Runs inside `publish`'s precheck: what it returns refuses the action. */
  onPrecheck?: () => void | Violation[] | Promise<void | Violation[]>;
  /** Runs inside `ship` before it takes effect. */
  onShip?: () => void | Promise<void>;
}
const FORBIDDEN = "FORBIDDEN";
const resolved = (output: unknown) => ({ outcome: "resolved", output });
export const SECRET_MARKER = "SECRET-MARKER-7f3a";

const strictKeys =
  <T>(allowed: readonly string[]) =>
  (value: unknown): T => {
    const record = value as Record<string, unknown>;
    const extra = Object.keys(record).filter((key) => !allowed.includes(key));
    if (extra.length > 0) throw new Error(`unexpected field(s): ${extra.join(", ")}`);
    return record as T;
  };

/**
 * The workflow the conformance suite drives: analyze (agent) -> draft (agent, with a check) -> legal (gate) -> review (gate
 * with edit and rework) -> publish (action behind review) -> release (gate) -> ship (action behind release).
 */
export function createReferenceWorkflow(
  effects: RefEffects,
  options: { leak?: boolean; autoRetry?: boolean; collapseHeldCopies?: boolean } = {},
): Workflow<RefInput> {
  const draftKeys = ["summary", "instruction", "previousDraft", "violations", "context"];
  return defineWorkflow<RefInput>({
    key: "conformance",
    policy: { maxStageAttempts: 2 },
    stages: [
      agentStage({
        name: "analyze",
        system: "Analyze the topic.",
        input: {
          schema: strictKeys<{ topic: string }>(["topic", "answer"]),
          build: ({ state }) => ({
            topic: (state.input as RefInput).topic,
            ...(state.answers.analyze ? { answer: state.answers.analyze.decision.selection } : {}),
          }),
        },
        outcomes: { needsDecision: choiceDecisionSpec(), blockedExternal: true },
        output: {
          schema: (value) => {
            const record = value as { notes?: unknown; secret?: unknown };
            if (typeof record.notes !== "string" || typeof record.secret !== "string")
              throw new Error("notes and secret are required");
            return record as { notes: string; secret: string };
          },
        },
      }),
      agentStage({
        name: "draft",
        system: "Write the draft.",
        input: {
          schema: strictKeys<Record<string, unknown>>(draftKeys),
          build: ({ state, context }) => ({
            summary: (state.outputs.analyze as { notes: string }).notes,
            ...(state.feedback.draft
              ? {
                  instruction: state.feedback.draft.text,
                  previousDraft: (state.feedback.draft.previousOutput as { text: string }).text,
                }
              : {}),
            ...(state.lastViolations.length > 0 ? { violations: state.lastViolations } : {}),
            ...(context.length > 0 ? { context: context.map((entry) => entry.payload) } : {}),
            ...(options.leak
              ? { secret: (state.outputs.analyze as { secret: string }).secret }
              : {}),
          }),
        },
        output: {
          schema: (value) => {
            const record = value as { text?: unknown };
            if (typeof record.text !== "string") throw new Error("text is required");
            return { text: record.text };
          },
        },
        checks: (output): Violation[] =>
          output.text.includes(FORBIDDEN)
            ? [{ rule: "forbidden_word", detail: `The text uses ${FORBIDDEN}.` }]
            : [],
      }),
      gateStage({ name: "legal", reviews: "draft", decisions: { approve: { to: "continue" } } }),
      messagePreviewGate<RefInput>({
        name: "review",
        reviews: "draft",
        reworkTo: "draft",
        build: ({ state }) => ({
          kind: "message_preview",
          text: (state.outputs.draft as { text: string }).text,
        }),
        validateEdit: (edited): Violation[] =>
          (edited as { text: string }).text.includes(FORBIDDEN)
            ? [{ rule: "forbidden_word", detail: `The text uses ${FORBIDDEN}.` }]
            : [],
      }),
      actionStage({
        name: "publish",
        requires: "review",
        autoRetry: options.autoRetry ?? true,
        precheck: async () => (await effects.onPrecheck?.()) || [],
        perform: async ({ state, idempotencyKey }) => {
          await effects.onPublish?.(idempotencyKey);
          effects.published.push((state.approved.review as { text: string }).text);
          return { action: "publish", result: { id: `pub-${effects.published.length}` } };
        },
      }),
      criticalActionGate<RefInput>({
        name: "release",
        onReject: { discard: true },
        onNotRecommended: { discard: true },
        build: ({ state }) => ({
          kind: "critical_action",
          whatItDoes: "Ships the published text.",
          impact: "Visible to everyone.",
          rationale: "It was reviewed.",
          recommendation: {
            verdict: (state.input as RefInput).recommend ?? "approve",
            reason: "The reviewer's call.",
          },
        }),
      }),
      actionStage({
        name: "ship",
        requires: "release",
        perform: async () => {
          await effects.onShip?.();
          effects.shipped.push("shipped");
          return { action: "ship", result: { id: `ship-${effects.shipped.length}` } };
        },
      }),
    ],
    signals: {
      customer_replied: {
        payload: (value) => {
          const record = value as { text?: unknown };
          if (typeof record.text !== "string") throw new Error("text is required");
          return { text: record.text };
        },
        rules: [
          {
            when: { stages: ["legal", "review"] },
            effects: [{ attach: true }, { reopen: "draft" }],
          },
          { when: { stages: ["analyze", "draft"] }, effects: [{ attach: true }] },
        ],
      },
      revoke: {
        payload: (value) => value ?? {},
        collapseHeldCopies: options.collapseHeldCopies ?? false,
        rules: [{ effects: [{ invalidate: "legal" }] }],
      },
      redraft: {
        payload: (value) => value ?? {},
        collapseHeldCopies: options.collapseHeldCopies ?? false,
        rules: [{ effects: [{ attach: true }, { reopen: "draft" }] }],
      },
    },
  });
}

interface Harness {
  engine: WorkflowEngine<RefInput>;
  workflow: Workflow<RefInput>;
  provider: FakeProvider;
  effects: RefEffects;
  store: EventStore;
  /** Provider requests as `{ stage, input }`. */
  requests(stage: string): { stage: string; input: Record<string, unknown> }[];
}

const PRICED = "priced/model";
const CALL_COST = 3500; // 1000 input tokens * 1 + 500 output tokens * 5, in micro-dollars
const pricing = createPricing({
  prices: {
    [PRICED]: {
      inputUsdMicrosPerMillionTokens: 1_000_000,
      outputUsdMicrosPerMillionTokens: 5_000_000,
    },
  },
});

export interface WorkflowConformanceSetup {
  /** A store for one test. Every test uses run ids of its own, so a shared database is fine. */
  (): Promise<{ store: EventStore; cleanup?(): Promise<void> }>;
}

function buildHarness(
  store: EventStore,
  options: {
    policy?: Partial<WorkflowPolicy>;
    leak?: boolean;
    autoRetry?: boolean;
    collapseHeldCopies?: boolean;
    ledger?: boolean;
    autoAdvance?: boolean;
  } = {},
  shared?: { effects: RefEffects },
): Harness & { ledger: ReturnType<typeof createMemoryLedger> } {
  const effects = shared?.effects ?? { published: [], shipped: [] };
  const workflow = createReferenceWorkflow(effects, {
    leak: options.leak ?? false,
    autoRetry: options.autoRetry ?? true,
    collapseHeldCopies: options.collapseHeldCopies ?? false,
  });
  const provider = createFakeProvider({
    defaultModel: PRICED,
    inputTokens: 1000,
    outputTokens: 500,
    respond: (request) =>
      request.schemaName === "analyze"
        ? resolved({ notes: "notes about the topic", secret: SECRET_MARKER })
        : { text: "A clean draft." },
  });
  const ledger = createMemoryLedger();
  const engine = createWorkflowEngine<RefInput>({
    workflow: options.ledger
      ? Object.assign(Object.create(workflow), {
          ledger: {
            enabled: true,
            monthlyCeilingUsdMicros: 1_000_000,
            scopeCeilingUsdMicros: 1_000_000,
            subjectHourlyLimit: 100,
            subjectDailyLimit: 100,
          },
        })
      : workflow,
    store,
    provider,
    pricing,
    ...(options.ledger ? { ledger } : {}),
    policy: () => options.policy ?? {},
    autoAdvance: options.autoAdvance ?? true,
  });
  return {
    engine,
    workflow,
    provider,
    effects,
    store,
    ledger,
    requests: (stage) =>
      provider.calls
        .filter((call) => call.schemaName === stage)
        .map((call) => ({
          stage: call.schemaName,
          input: JSON.parse(call.messages[0]?.content ?? "{}") as Record<string, unknown>,
        })),
  };
}

const approve = { decision: "approve", decidedBy: "reviewer" } as const;

/** A store that lets another writer in right before the next append that matches: a real conflict, with no sleeps. */
function interleavedStore(store: EventStore) {
  let pending: { matches: (payload: EventPayload) => boolean; write(): unknown } | undefined;
  return {
    before(matches: (payload: EventPayload) => boolean, write: () => unknown): void {
      pending = { matches, write };
    },
    store: {
      load: (runId: string) => store.load(runId),
      listRunIds: () => store.listRunIds(),
      async append(runId: string, expectedLastSeq: number, payloads: readonly EventPayload[]) {
        if (pending && payloads.some(pending.matches)) {
          const { write } = pending;
          pending = undefined;
          await write();
        }
        return store.append(runId, expectedLastSeq, payloads);
      },
    } satisfies EventStore,
  };
}

const writes =
  (type: EventPayload["type"], stage?: string) =>
  (payload: EventPayload): boolean =>
    payload.type === type &&
    (stage === undefined || ("stage" in payload && payload.stage === stage));

export function runWorkflowConformance(
  name: string,
  setup: WorkflowConformanceSetup,
  skip = false,
): void {
  const suite = skip ? describe.skip : describe;
  suite(`workflow conformance: ${name}`, () => {
    async function scenario(
      options: Parameters<typeof buildHarness>[1],
      body: (harness: ReturnType<typeof buildHarness>, runId: string) => Promise<void>,
    ) {
      const { store, cleanup } = await setup();
      try {
        await body(buildHarness(store, options), uniqueRun("run"));
      } finally {
        await cleanup?.();
      }
    }
    const start = (harness: Harness, runId: string) =>
      harness.engine.start({ runId, input: { topic: "t" }, version: "v1" });
    /** Runs to the `review` gate (draft done, legal approved). */
    async function atReview(harness: Harness, runId: string) {
      await start(harness, runId);
      return harness.engine.decide(runId, "legal", approve);
    }

    // ---- concurrent writers: what already happened is never lost to an optimistic conflict ----
    describe("another writer while a step runs", () => {
      interface Race {
        /** The process running the step. */
        first: ReturnType<typeof buildHarness>;
        /** Another process over the same log: it only records. */
        other: ReturnType<typeof buildHarness>;
        /** A third one, for what arrives while `other` is busy running a step. */
        third: ReturnType<typeof buildHarness>;
        /** Another process that also drives runs (`autoAdvance`). */
        peer: ReturnType<typeof buildHarness>;
        before: ReturnType<typeof interleavedStore>["before"];
        runId: string;
        of(type: WorkflowEvent["type"], stage?: string): Promise<WorkflowEvent[]>;
      }
      async function race(
        body: (context: Race) => Promise<void>,
        declared: { autoRetry?: boolean; collapseHeldCopies?: boolean } = {},
      ) {
        const { store, cleanup } = await setup();
        try {
          const between = interleavedStore(store);
          const effects: RefEffects = { published: [], shipped: [] };
          const runId = uniqueRun("race");
          await body({
            first: buildHarness(between.store, declared, { effects }),
            other: buildHarness(store, { ...declared, autoAdvance: false }, { effects }),
            third: buildHarness(store, { ...declared, autoAdvance: false }, { effects }),
            peer: buildHarness(store, declared, { effects }),
            before: between.before,
            runId,
            of: async (type, stage) =>
              (await store.load(runId)).filter(
                (event) =>
                  event.type === type &&
                  (stage === undefined || ("stage" in event && event.stage === stage)),
              ),
          });
        } finally {
          await cleanup?.();
        }
      }
      const claim = ({ other, runId }: Race) =>
        other.engine.assign(runId, { to: "ana", by: "ana" });
      const signal = ({ other, runId }: Race, name: string) =>
        other.engine.signal(runId, { name, key: "k1", payload: { text: "one more thing" } });

      test("a claim of the run while an action runs: the effect happens once, is logged once and the run goes on", () =>
        race(async (context) => {
          const { first, before, runId, of } = context;
          await atReview(first, runId);
          before(writes("action_executed"), () => claim(context));
          const state = await first.engine.decide(runId, "review", approve);
          expect(first.effects.published).toHaveLength(1);
          expect(await of("action_executed", "publish")).toHaveLength(1);
          expect(state.currentStage).toBe("release");
          expect(state.owner).toBe("ana");
        }));

      test("a signal that would revoke the approval cannot take back an action that is running or has run", async () => {
        for (const moment of ["action_executed", "stage_completed"] as const)
          await race(async (context) => {
            const { first, before, runId, of } = context;
            await atReview(first, runId);
            before(writes(moment, "publish"), () => signal(context, "revoke"));
            const state = await first.engine.decide(runId, "review", approve);
            expect(first.effects.published).toHaveLength(1);
            expect(await of("action_executed", "publish")).toHaveLength(1);
            expect(await of("signal_received")).toHaveLength(1);
            expect(state.currentStage).toBe("release");
            expect(state.approvals.legal).toBeDefined();
          });
      });

      /** Holds the first publish until released, like a worker whose lease was lost in the middle of the external call. */
      function holdFirstPublish(then?: (context: Race) => Promise<unknown>) {
        const keys: string[] = [];
        let release!: () => void;
        let entered!: () => void;
        const released = new Promise<void>((resolve) => (release = resolve));
        const reached = new Promise<void>((resolve) => (entered = resolve));
        return {
          keys,
          reached,
          release,
          hook: (context: Race) => async (key: string) => {
            keys.push(key);
            if (keys.length > 1) return void (await then?.(context));
            entered();
            await released;
          },
        };
      }

      test("a revocation that arrives while the action runs is not retried under: a failed call may have happened, so a person decides", () =>
        race(async (context) => {
          const { first, runId } = context;
          await atReview(first, runId);
          let calls = 0;
          first.effects.onPublish = async () => {
            calls++;
            await signal(context, "revoke");
            throw new Error("the send got no answer");
          };
          const state = await first.engine.decide(runId, "review", approve);
          expect(state).toMatchObject({
            status: "needs_intervention",
            currentStage: "publish",
            intervention: { cause: "signal_held" },
            heldRewind: { stage: "legal" },
          });
          expect(calls).toBe(1);
          await expect(first.engine.resume(runId, { by: "ops" })).rejects.toBeInstanceOf(
            HeldSignalError,
          );
          const applied = await first.engine.resume(runId, {
            by: "ops",
            heldSignal: { choice: "apply", seq: state.heldRewind?.seq as number },
          });
          expect(applied).toMatchObject({ status: "waiting_gate", currentStage: "legal" });
          expect(applied.approvals.legal).toBeUndefined();
          expect(calls).toBe(1);
        }));

      test("a revocation that arrives during the precheck stops the action before it runs", () =>
        race(async (context) => {
          const { first, runId } = context;
          await atReview(first, runId);
          first.effects.onPrecheck = async () => {
            first.effects.onPrecheck = () => {};
            await signal(context, "revoke");
          };
          const state = await first.engine.decide(runId, "review", approve);
          expect(first.effects.published).toHaveLength(0);
          expect(state).toMatchObject({ status: "waiting_gate", currentStage: "legal" });
        }));

      test("a run paused before the call was made is not performed: resume does it", () =>
        race(async (context) => {
          const { first, other, runId } = context;
          await atReview(first, runId);
          first.effects.onPrecheck = async () => {
            first.effects.onPrecheck = () => {};
            const log = await other.store.load(runId);
            await other.store.append(runId, log.length, [
              { type: "intervention_requested", stage: "publish", reason: "Stop for now." },
            ]);
          };
          const paused = await first.engine.decide(runId, "review", approve);
          expect(paused.status).toBe("needs_intervention");
          expect(first.effects.published).toHaveLength(0);
          await first.engine.resume(runId, { by: "ops" });
          expect(first.effects.published).toHaveLength(1);
        }));

      test("a newer attempt that fails before calling does not send the run back while an older one is unaccounted for", () =>
        race(async (context) => {
          const { first, other, third, runId } = context;
          await atReview(first, runId);
          const held = holdFirstPublish();
          first.effects.onPublish = held.hook(context);
          const older = first.engine.decide(runId, "review", approve);
          await held.reached;
          first.effects.onPrecheck = async () => {
            await third.engine.signal(runId, { name: "revoke", key: "k1", payload: {} });
            throw new Error("the lookup failed");
          };
          const failed = await other.engine.step(runId);
          expect(failed).toMatchObject({
            currentStage: "publish",
            heldRewind: { stage: "legal" },
            intervention: { cause: "signal_held" },
          });
          expect(failed.approvals.legal).toBeDefined();
          held.release();
          await older;
          expect(first.effects.published).toHaveLength(1);
        }));

      test("a signal delivered to a second process while the action runs does not drive the run", () =>
        race(async (context) => {
          const { first, peer, runId, of } = context;
          await atReview(first, runId);
          let calls = 0;
          first.effects.onPublish = async () => {
            calls++;
            const delivered = await peer.engine.signal(runId, {
              name: "revoke",
              key: "k1",
              payload: {},
            });
            expect(delivered.state.status).toBe("running");
            throw new Error("the send got no answer");
          };
          const state = await first.engine.decide(runId, "review", approve);
          expect(calls).toBe(1);
          expect(await of("stage_failed", "publish")).toHaveLength(1);
          expect(state.intervention?.cause).toBe("signal_held");
        }));

      test("a version change gives the open question a new identity, and an answered one stays answered", () =>
        scenario({}, async (harness, runId) => {
          harness.provider.script({
            outcome: "needs_decision",
            request: {
              kind: "choice",
              question: "Which path?",
              options: [
                { id: "a", label: "Fast", consequences: "Riskier.", recommended: true },
                { id: "b", label: "Slow", consequences: "Costlier." },
              ],
            },
          });
          const asked = await start(harness, runId);
          const changed = await harness.engine.changeVersion(runId, { version: "v2", by: "ops" });
          const pick = { decision: "choose", decidedBy: "ana", selection: ["a"] };
          await expect(
            harness.engine.answer(runId, pick, {
              requestSeq: asked.pendingDecision?.seq as number,
            }),
          ).rejects.toBeInstanceOf(DecisionNotOpenError);
          const requestSeq = changed.pendingDecision?.seq as number;
          await harness.engine.answer(runId, pick, { requestSeq });
          await expect(harness.engine.answer(runId, pick, { requestSeq })).rejects.toBeInstanceOf(
            DecisionAlreadyAnsweredError,
          );
        }));

      test("an attempt that never reported is not repeated under a revocation until a person says so, with the same key", () =>
        race(async (context) => {
          const { first, other, runId } = context;
          await atReview(first, runId);
          const held = holdFirstPublish();
          first.effects.onPublish = held.hook(context);
          const lost = first.engine.decide(runId, "review", approve);
          await held.reached;
          await signal(context, "revoke");
          // The recovery of the step the lost worker held.
          const paused = await other.engine.step(runId);
          expect(paused).toMatchObject({
            status: "needs_intervention",
            intervention: { cause: "signal_held" },
          });
          expect(held.keys).toHaveLength(1);
          await other.engine.resume(runId, {
            by: "ops",
            heldSignal: { choice: "dismiss", seq: paused.heldRewind?.seq as number },
          });
          const done = await other.engine.step(runId);
          expect(done.currentStage).toBe("release");
          expect(new Set(held.keys).size).toBe(1);
          held.release();
          await lost;
        }));

      test("a newer attempt that fails does not send the run back while an older one is unaccounted for", () =>
        race(async (context) => {
          const { first, other, runId, of } = context;
          await atReview(first, runId);
          const held = holdFirstPublish(async ({ third }) => {
            await third.engine.signal(runId, { name: "revoke", key: "k1", payload: {} });
            throw new Error("the external system refused");
          });
          first.effects.onPublish = held.hook(context);
          const older = first.engine.decide(runId, "review", approve);
          await held.reached;
          const failed = await other.engine.step(runId);
          expect(failed).toMatchObject({
            status: "needs_intervention",
            currentStage: "publish",
            intervention: { cause: "signal_held" },
          });
          held.release();
          await older;
          // The older attempt did publish: it is logged, and resuming completes without publishing again.
          await other.engine.resume(runId, { by: "ops" });
          expect((await other.engine.step(runId)).currentStage).toBe("release");
          expect(first.effects.published).toHaveLength(1);
          expect(held.keys).toHaveLength(2);
          expect(new Set(held.keys).size).toBe(1);
          expect(await of("action_executed", "publish")).toHaveLength(1);
        }));

      test("a signal that arrives after a newer attempt failed is still held while the older one is unaccounted for", () =>
        race(async (context) => {
          const { first, other, third, runId } = context;
          await atReview(first, runId);
          const held = holdFirstPublish();
          first.effects.onPublish = held.hook(context);
          const older = first.engine.decide(runId, "review", approve);
          await held.reached;
          // The newer attempt fails before calling anything: that says nothing about the older one.
          first.effects.onPrecheck = () => {
            throw new Error("the lookup failed");
          };
          await other.engine.step(runId);
          const { state } = await third.engine.signal(runId, {
            name: "revoke",
            key: "k1",
            payload: {},
          });
          expect(state).toMatchObject({ currentStage: "publish", heldRewind: { stage: "legal" } });
          expect(state.approvals.legal).toBeDefined();
          // The run was waiting for another reason: the signal that arrived since is not dropped unnamed.
          await expect(third.engine.resume(runId, { by: "ops" })).rejects.toBeInstanceOf(
            HeldSignalError,
          );
          held.release();
          await older;
          expect(first.effects.published).toHaveLength(1);
        }));

      /** Stalls the next precheck until released, like an attempt that outlived its lease before calling anything. */
      function stallNextPrecheck(effects: RefEffects) {
        let release!: () => void;
        let entered!: () => void;
        const released = new Promise<void>((resolve) => (release = resolve));
        const reached = new Promise<void>((resolve) => (entered = resolve));
        effects.onPrecheck = async () => {
          effects.onPrecheck = () => {};
          entered();
          await released;
        };
        return { reached, release };
      }

      test("an attempt replaced while it prechecked never performs: revoked and approved again, the action runs once", () =>
        race(async (context) => {
          const { first, other, third, runId } = context;
          await atReview(first, runId);
          const stalled = stallNextPrecheck(first.effects);
          const stale = first.engine.decide(runId, "review", approve);
          await stalled.reached;
          await third.engine.signal(runId, { name: "revoke", key: "k1", payload: {} });
          const paused = await other.engine.step(runId);
          await other.engine.resume(runId, {
            by: "ops",
            heldSignal: { choice: "apply", seq: paused.heldRewind?.seq as number },
          });
          await other.engine.advance(runId);
          await other.engine.decide(runId, "legal", approve);
          await other.engine.advance(runId);
          await other.engine.decide(runId, "review", approve);
          stalled.release();
          await stale;
          await other.engine.step(runId);
          expect(first.effects.published).toHaveLength(1);
        }));

      test("without automatic retry, one resume performs once: the replaced attempt neither performs nor drives the run", () =>
        race(
          async (context) => {
            const { first, other, runId } = context;
            await atReview(first, runId);
            const stalled = stallNextPrecheck(first.effects);
            const stale = first.engine.decide(runId, "review", approve);
            await stalled.reached;
            expect((await other.engine.step(runId)).intervention?.cause).toBe("not_retryable");
            await other.engine.resume(runId, { by: "ops" });
            const held = holdFirstPublish();
            first.effects.onPublish = held.hook(context);
            const second = other.engine.step(runId);
            await held.reached;
            stalled.release();
            const woke = await stale;
            expect(held.keys).toHaveLength(1);
            expect(woke.status).toBe("running");
            held.release();
            expect((await second).currentStage).toBe("release");
          },
          { autoRetry: false },
        ));

      test("a choice about a held signal answers what the person saw, and only the two choices exist", () =>
        race(async (context) => {
          const { first, other, runId } = context;
          await atReview(first, runId);
          first.effects.onPublish = async () => {
            first.effects.onPublish = () => {};
            await signal(context, "revoke");
            throw new Error("the send got no answer");
          };
          const held = await first.engine.decide(runId, "review", approve);
          const seen = held.heldRewind?.seq as number;
          const { state } = await other.engine.signal(runId, {
            name: "revoke",
            key: "k2",
            payload: {},
          });
          const latest = state.heldRewind?.seq as number;
          expect(latest).toBeGreaterThan(seen);
          const resume = (choice: string, seq: number) =>
            first.engine.resume(runId, {
              by: "ops",
              heldSignal: { choice: choice as "apply", seq },
            });
          await expect(resume("dismiss", seen)).rejects.toBeInstanceOf(HeldSignalError);
          await expect(resume("Apply", latest)).rejects.toBeInstanceOf(HeldSignalError);
          expect(first.effects.published).toHaveLength(0);
          expect((await resume("apply", latest)).currentStage).toBe("legal");
          // Nothing is waiting anymore: a choice made on an old read is refused, not ignored.
          await expect(resume("dismiss", latest)).rejects.toBeInstanceOf(HeldSignalError);
        }));

      test("an action that says it must not be repeated goes to a person at once, and runs again only on resume", () =>
        race(async ({ first, runId }) => {
          await atReview(first, runId);
          const keys: string[] = [];
          first.effects.onPublish = (key) => {
            keys.push(key);
            if (keys.length === 1) throw new ActionNotRetryableError("the send got no answer");
          };
          const paused = await first.engine.decide(runId, "review", approve);
          expect(paused).toMatchObject({
            status: "needs_intervention",
            currentStage: "publish",
            intervention: { cause: "not_retryable" },
          });
          expect(keys).toHaveLength(1);
          const done = await first.engine.resume(runId, { by: "ops" });
          expect(done.currentStage).toBe("release");
          expect(keys).toHaveLength(2);
          expect(new Set(keys).size).toBe(1);
        }));

      test("a revocation asked while such an action ran does not send the run back: its outcome is unknown", () =>
        race(async (context) => {
          const { first, runId } = context;
          await atReview(first, runId);
          let calls = 0;
          first.effects.onPublish = async () => {
            calls++;
            await signal(context, "revoke");
            throw new ActionNotRetryableError("the send got no answer");
          };
          const state = await first.engine.decide(runId, "review", approve);
          expect(state).toMatchObject({
            status: "needs_intervention",
            currentStage: "publish",
            intervention: { cause: "signal_held" },
          });
          expect(state.approvals.legal).toBeDefined();
          expect(calls).toBe(1);
        }));

      test("an action declared without automatic retry is not repeated after any failure", () =>
        race(
          async ({ first, runId }) => {
            await atReview(first, runId);
            let calls = 0;
            first.effects.onPublish = () => {
              calls++;
              throw new Error("the external system timed out");
            };
            const state = await first.engine.decide(runId, "review", approve);
            expect(state.intervention?.cause).toBe("not_retryable");
            // Whoever resumes reads what actually failed.
            expect(state.intervention?.reason).toContain("timed out");
            expect(calls).toBe(1);
          },
          { autoRetry: false },
        ));

      test("an action declared without automatic retry is not repeated after an attempt that never reported", () =>
        race(
          async (context) => {
            const { first, other, runId } = context;
            await atReview(first, runId);
            const held = holdFirstPublish();
            first.effects.onPublish = held.hook(context);
            const lost = first.engine.decide(runId, "review", approve);
            await held.reached;
            const paused = await other.engine.step(runId);
            expect(paused.intervention?.cause).toBe("not_retryable");
            expect(held.keys).toHaveLength(1);
            await other.engine.resume(runId, { by: "ops" });
            expect((await other.engine.step(runId)).currentStage).toBe("release");
            expect(held.keys).toHaveLength(2);
            held.release();
            await lost;
          },
          { autoRetry: false },
        ));

      test("a revocation asked during a call that reports nothing was performed applies on its own, with no person", () =>
        race(async (context) => {
          const { first, runId, of } = context;
          await atReview(first, runId);
          let calls = 0;
          first.effects.onPublish = async () => {
            calls++;
            await signal(context, "revoke");
            throw new ActionNotPerformedError("the connection was refused");
          };
          const state = await first.engine.decide(runId, "review", approve);
          expect(state).toMatchObject({
            status: "waiting_gate",
            currentStage: "legal",
            heldRewind: null,
          });
          expect(state.approvals.legal).toBeUndefined();
          expect(await of("intervention_requested")).toEqual([]);
          // The log itself says this attempt did nothing, for whoever reads it later.
          expect(await of("stage_failed", "publish")).toMatchObject([{ outcomeUnknown: false }]);
          expect(calls).toBe(1);
        }));

      const refusal = [{ rule: "refused", detail: "This may not be sent anymore." }];

      test("after a call that reports nothing was performed and a precheck that refuses, a signal back applies at once", () =>
        race(async (context) => {
          const { first, runId } = context;
          await atReview(first, runId);
          first.effects.onPublish = () => {
            first.effects.onPrecheck = () => refusal;
            throw new ActionNotPerformedError("the connection was refused");
          };
          const refused = await first.engine.decide(runId, "review", approve);
          expect(refused.intervention?.cause).toBe("precheck_failed");
          const { state } = await signal(context, "revoke");
          expect(state).toMatchObject({ currentStage: "legal", heldRewind: null });
          const resumed = await first.engine.resume(runId, { by: "system" });
          expect(resumed).toMatchObject({ status: "waiting_gate", currentStage: "legal" });
        }));

      test("without automatic retry, a call that reports nothing was performed still waits for a person, and a signal back needs no choice", () =>
        race(
          async (context) => {
            const { first, runId } = context;
            await atReview(first, runId);
            let calls = 0;
            first.effects.onPublish = () => {
              calls++;
              throw new ActionNotPerformedError("the connection was refused");
            };
            const paused = await first.engine.decide(runId, "review", approve);
            expect(paused.intervention?.cause).toBe("not_retryable");
            expect(calls).toBe(1);
            const { state } = await signal(context, "revoke");
            expect(state).toMatchObject({ currentStage: "legal", heldRewind: null });
          },
          { autoRetry: false },
        ));

      test("an attempt of unknown outcome stays unaccounted for when a later one reports nothing was performed", async () => {
        for (const moment of ["during", "after"] as const)
          await race(async (context) => {
            const { first, runId } = context;
            await atReview(first, runId);
            let calls = 0;
            first.effects.onPublish = async () => {
              calls++;
              if (calls === 1) throw new Error("the send got no answer");
              if (moment === "during") await signal(context, "revoke");
              throw new ActionNotPerformedError("the connection was refused");
            };
            await first.engine.decide(runId, "review", approve);
            if (moment === "after") await signal(context, "revoke");
            const { state } = await first.engine.getView(runId);
            expect(state).toMatchObject({
              status: "needs_intervention",
              currentStage: "publish",
              heldRewind: { stage: "legal" },
            });
            expect(state.approvals.legal).toBeDefined();
            expect(calls).toBe(2);
          });
      });

      test("an older attempt still out keeps the signal held past a newer one that did nothing, and its result keeps the run ahead", () =>
        race(async (context) => {
          const { first, other, third, runId } = context;
          await atReview(first, runId);
          const held = holdFirstPublish(async () => {
            await third.engine.signal(runId, { name: "revoke", key: "k1", payload: {} });
            throw new ActionNotPerformedError("the connection was refused");
          });
          first.effects.onPublish = held.hook(context);
          const older = first.engine.decide(runId, "review", approve);
          await held.reached;
          const failed = await other.engine.step(runId);
          expect(failed).toMatchObject({ currentStage: "publish", heldRewind: { stage: "legal" } });
          held.release();
          await older;
          const done = await first.engine.resume(runId, { by: "ops" });
          expect(done.currentStage).toBe("release");
          expect(done.approvals.legal).toBeDefined();
          expect(first.effects.published).toHaveLength(1);
        }));

      test("an action that ran is never gone back over, also when a later action reports nothing was performed", () =>
        race(async (context) => {
          const { first, runId } = context;
          await atReview(first, runId);
          await first.engine.decide(runId, "review", approve);
          first.effects.onShip = async () => {
            await signal(context, "revoke");
            throw new ActionNotPerformedError("the connection was refused");
          };
          const during = await first.engine.decide(runId, "release", approve);
          expect(during).toMatchObject({ status: "needs_intervention", currentStage: "ship" });
          const { state } = await first.engine.signal(runId, {
            name: "redraft",
            key: "after",
            payload: {},
          });
          expect(state).toMatchObject({ currentStage: "ship", heldRewind: null });
          expect(state.approvals.legal).toBeDefined();
          expect(state.outputs.publish).toBeDefined();
          expect(first.effects.published).toHaveLength(1);
        }));

      /** A first call of unknown outcome, then a refusing precheck: the run waits for a person and every signal back is held. */
      async function refusedAfterUnknown({ first, runId }: Race) {
        await atReview(first, runId);
        first.effects.onPublish = () => {
          first.effects.onPrecheck = () => refusal;
          throw new Error("the send got no answer");
        };
        return first.engine.decide(runId, "review", approve);
      }

      test("a signal sent again while it is held writes nothing, whatever its key, and the person's answer stays good", () =>
        race(
          async (context) => {
            const { first, other, runId } = context;
            await refusedAfterUnknown(context);
            const send = (key: string, payload: unknown) =>
              other.engine.signal(runId, { name: "revoke", key, payload });
            const { state: held } = await send("1", { reason: "refused", by: "system" });
            const length = (await first.store.load(runId)).length;
            // A store may give the payload back with its keys in another order: it is still the same signal.
            for (const [key, payload] of [
              ["2", { reason: "refused", by: "system" }],
              ["3", { by: "system", reason: "refused" }],
            ] as const) {
              const again = await send(key, payload);
              expect(again.duplicate).toBe(true);
              expect(again.state.heldRewind?.seq).toBe(held.heldRewind?.seq as number);
            }
            expect(await first.store.load(runId)).toHaveLength(length);
            // A sender that keys each resend by the log position does not grow the log either.
            for (let resend = 0; resend < 3; resend++) {
              const at = (await first.store.load(runId)).length;
              await send(String(at), { reason: "refused", by: "system" });
            }
            expect(await first.store.load(runId)).toHaveLength(length);
            const applied = await first.engine.resume(runId, {
              by: "ops",
              heldSignal: { choice: "apply", seq: held.heldRewind?.seq as number },
            });
            expect(applied).toMatchObject({ status: "waiting_gate", currentStage: "legal" });
          },
          { collapseHeldCopies: true },
        ));

      test("another event with the same payload is a new signal: written, its key counts, and an older answer is refused", () =>
        race(async (context) => {
          const { first, other, runId } = context;
          await refusedAfterUnknown(context);
          const send = (key: string) =>
            other.engine.signal(runId, { name: "revoke", key, payload: {} });
          const { state: held } = await send("msg-1");
          const second = await send("msg-2");
          expect(second.duplicate).toBe(false);
          const seen = held.heldRewind?.seq as number;
          const latest = second.state.heldRewind?.seq as number;
          expect(latest).toBeGreaterThan(seen);
          const resume = (choice: "apply" | "dismiss", seq: number) =>
            first.engine.resume(runId, { by: "ops", heldSignal: { choice, seq } });
          await expect(resume("dismiss", seen)).rejects.toBeInstanceOf(HeldSignalError);
          expect((await resume("apply", latest)).currentStage).toBe("legal");
          await first.engine.decide(runId, "legal", approve);
          // Redelivered after it was answered: it was counted, so it does not revoke the new approval.
          const again = await send("msg-2");
          expect(again.duplicate).toBe(true);
          expect(again.state).toMatchObject({ currentStage: "review" });
          expect(again.state.approvals.legal).toBeDefined();
        }));

      test("without automatic retry, a signal back during a call that did nothing applies and still waits for resume", () =>
        race(
          async (context) => {
            const { first, runId } = context;
            await atReview(first, runId);
            let calls = 0;
            first.effects.onPublish = async () => {
              calls++;
              await signal(context, "revoke");
              throw new ActionNotPerformedError("the connection was refused");
            };
            const state = await first.engine.decide(runId, "review", approve);
            expect(state).toMatchObject({
              status: "needs_intervention",
              currentStage: "legal",
              heldRewind: null,
              intervention: { stage: "legal", cause: "not_retryable" },
            });
            expect(state.approvals.legal).toBeUndefined();
            expect(calls).toBe(1);
            const resumed = await first.engine.resume(runId, { by: "ops" });
            expect(resumed).toMatchObject({ status: "waiting_gate", currentStage: "legal" });
          },
          { autoRetry: false },
        ));

      /** A point where a call stops until released. */
      function pause() {
        const reached = Promise.withResolvers<void>();
        const released = Promise.withResolvers<void>();
        return {
          reached: reached.promise,
          release: () => released.resolve(),
          wait: () => {
            reached.resolve();
            return released.promise;
          },
        };
      }

      test("a replaced attempt stops driving however it ends: the newer one alone goes on", async () => {
        for (const ends of ["precheck throws", "perform throws", "perform succeeds"] as const)
          await race(async (context) => {
            const { first, peer, runId, of } = context;
            await atReview(first, runId);
            const older = pause();
            const newer = pause();
            const newerCall = ends === "precheck throws" ? 1 : 2;
            let calls = 0;
            if (ends === "precheck throws")
              first.effects.onPrecheck = async () => {
                first.effects.onPrecheck = () => {};
                await older.wait();
                throw new Error("the lookup failed");
              };
            first.effects.onPublish = async () => {
              calls++;
              if (calls === newerCall) return newer.wait();
              if (calls > newerCall || ends === "precheck throws") return;
              await older.wait();
              if (ends === "perform throws") throw new Error("the send got no answer");
            };
            const stale = first.engine.decide(runId, "review", approve);
            await older.reached;
            const taken = peer.engine.advance(runId);
            await newer.reached;
            older.release();
            const woke = await stale;
            expect(woke.status).toBe("running");
            expect(calls).toBe(newerCall);
            expect(await of("stage_started", "publish")).toHaveLength(2);
            expect(
              (await of("gate_opened")).filter(
                (event) => "gate" in event && event.gate === "release",
              ),
            ).toEqual([]);
            // Even an effect that happened is only logged (late): the newer attempt completes the stage.
            expect(woke.currentStage).toBe("publish");
            if (ends === "perform succeeds")
              expect(await of("action_executed", "publish")).toMatchObject([{ isLate: true }]);
            newer.release();
            expect(await taken).toMatchObject({ status: "waiting_gate", currentStage: "release" });
            expect(await of("stage_completed", "publish")).toHaveLength(1);
          });
      });

      test("a replaced model call is logged and goes no further: no third attempt is paid beside the newer one", () =>
        race(async (context) => {
          const { first, other, before, runId, of } = context;
          before(writes("model_called", "draft"), async () => {
            const log = await other.store.load(runId);
            await other.store.append(runId, log.length, [
              { type: "stage_started", stage: "draft", attempt: 2, version: "v1" },
            ]);
          });
          const state = await start(first, runId);
          expect(state).toMatchObject({ status: "running", currentStage: "draft" });
          expect(first.requests("draft")).toHaveLength(1);
          expect(await of("model_called", "draft")).toHaveLength(1);
        }));

      test("a signal that sends the run back hands it to its sender: the superseded executor writes only what happened", () =>
        race(async (context) => {
          const { first, peer, before, runId, of } = context;
          before(writes("model_called", "draft"), () =>
            peer.engine.signal(runId, { name: "redraft", key: "k1", payload: { text: "again" } }),
          );
          const state = await start(first, runId);
          expect(state).toMatchObject({ status: "waiting_gate", currentStage: "legal" });
          expect(await of("model_called", "draft")).toMatchObject([{}, { isLate: true }]);
          expect(await of("stage_completed", "draft")).toHaveLength(1);
        }));

      test("an answer about a held signal sent again while the first one runs drives nothing", () =>
        race(async (context) => {
          const { first, other, peer, runId } = context;
          await atReview(first, runId);
          first.effects.onPublish = async () => {
            first.effects.onPublish = () => {};
            await signal(context, "revoke");
            throw new Error("the send got no answer");
          };
          await first.engine.decide(runId, "review", approve);
          const { state: held } = await other.engine.getView(runId);
          const answer = {
            by: "ops",
            heldSignal: { choice: "dismiss" as const, seq: held.heldRewind?.seq as number },
          };
          const slow = pause();
          let calls = 0;
          first.effects.onPublish = async () => {
            if (++calls === 1) await slow.wait();
          };
          const resumed = first.engine.resume(runId, answer);
          await slow.reached;
          expect(await peer.engine.resume(runId, answer)).toMatchObject({
            status: "running",
            currentStage: "publish",
          });
          expect(calls).toBe(1);
          slow.release();
          expect((await resumed).currentStage).toBe("release");
        }));

      test("an executor left behind by an applied held signal writes nothing after it", () =>
        race(
          async (context) => {
            const { first, other, runId } = context;
            await atReview(first, runId);
            const slow = pause();
            let calls = 0;
            first.effects.onPublish = async () => {
              calls++;
              await signal(context, "redraft");
              await slow.wait();
              throw new ActionNotPerformedError("the connection was refused");
            };
            const stale = first.engine.decide(runId, "review", approve);
            await slow.reached;
            const seq = (await other.engine.step(runId)).heldRewind?.seq as number;
            await other.engine.resume(runId, {
              by: "ops",
              heldSignal: { choice: "apply", seq },
            });
            const length = (await first.store.load(runId)).length;
            slow.release();
            expect(await stale).toMatchObject({ status: "running", currentStage: "draft" });
            expect(await first.store.load(runId)).toHaveLength(length);
            expect(calls).toBe(1);
          },
          { autoRetry: false },
        ));

      test("an attempt the run was resumed past does not perform again: whoever resumed runs it", () =>
        race(
          async (context) => {
            const { first, other, runId } = context;
            await atReview(first, runId);
            const older = pause();
            let calls = 0;
            first.effects.onPublish = async () => {
              if (++calls > 1) return;
              await older.wait();
              throw new Error("the send got no answer");
            };
            const stale = first.engine.decide(runId, "review", approve);
            await older.reached;
            expect((await other.engine.step(runId)).intervention?.cause).toBe("not_retryable");
            await other.engine.resume(runId, { by: "ops" });
            older.release();
            expect(await stale).toMatchObject({ status: "running", currentStage: "publish" });
            expect(calls).toBe(1);
            expect((await other.engine.step(runId)).currentStage).toBe("release");
            expect(calls).toBe(2);
          },
          { autoRetry: false },
        ));

      test("two different signals held at once: sending either of them again writes nothing", () =>
        race(
          async (context) => {
            const { first, other, runId } = context;
            await refusedAfterUnknown(context);
            const send = (name: string, key: string) =>
              other.engine.signal(runId, { name, key, payload: {} });
            await send("redraft", "a");
            expect((await send("revoke", "b")).duplicate).toBe(false);
            const length = (await first.store.load(runId)).length;
            expect((await send("redraft", "c")).duplicate).toBe(true);
            expect((await send("revoke", "d")).duplicate).toBe(true);
            expect(await first.store.load(runId)).toHaveLength(length);
          },
          { collapseHeldCopies: true },
        ));

      test("the same signal delivered by two processes at once is held once", () =>
        race(
          async (context) => {
            const { first, other, before, runId, of } = context;
            await refusedAfterUnknown(context);
            before(writes("signal_received"), () =>
              other.engine.signal(runId, { name: "revoke", key: "theirs", payload: {} }),
            );
            const raced = await first.engine.signal(runId, {
              name: "revoke",
              key: "mine",
              payload: {},
            });
            expect(raced.duplicate).toBe(true);
            expect(await of("signal_received")).toHaveLength(1);
          },
          { collapseHeldCopies: true },
        ));

      test("another process pausing the run while the action runs: the effect is still logged, and resume completes without doing it again", () =>
        race(async (context) => {
          const { first, other, before, runId, of } = context;
          await atReview(first, runId);
          before(writes("action_executed"), async () => {
            const log = await other.store.load(runId);
            await other.store.append(runId, log.length, [
              {
                type: "intervention_requested",
                stage: "publish",
                reason: "Someone else failed it.",
              },
            ]);
          });
          const paused = await first.engine.decide(runId, "review", approve);
          expect(paused.status).toBe("needs_intervention");
          expect(await of("action_executed", "publish")).toMatchObject([{ isLate: true }]);
          const resumed = await first.engine.resume(runId, { by: "ops" });
          expect(resumed.currentStage).toBe("release");
          expect(first.effects.published).toHaveLength(1);
        }));

      test("a model call is paid once and logged, whatever another writer records meanwhile", async () => {
        const writers = [claim, (context: Race) => signal(context, "customer_replied")];
        for (const write of writers)
          await race(async (context) => {
            const { first, before, runId, of } = context;
            before(writes("model_called", "draft"), () => write(context));
            const state = await start(first, runId);
            expect(first.requests("draft")).toHaveLength(1);
            expect(await of("model_called", "draft")).toHaveLength(1);
            expect(state.currentStage).toBe("legal");
            expect(state.cost.totalUsdMicros).toBe(2 * CALL_COST);
          });
      });

      test("a signal that reopens the stage being drafted keeps the cost, drops the stale output and drafts again with it", () =>
        race(async (context) => {
          const { first, before, runId, of } = context;
          first.provider.script(
            resolved({ notes: "n", secret: "s" }),
            { text: "Old draft" },
            { text: "New draft" },
          );
          before(writes("model_called", "draft"), () => signal(context, "redraft"));
          // The signal sent the run back: the executor it superseded logs its call and stops.
          expect(await start(first, runId)).toMatchObject({
            status: "running",
            currentStage: "draft",
          });
          expect(first.requests("draft")).toHaveLength(1);
          const state = await first.engine.advance(runId);
          expect(first.requests("draft").map((request) => request.input.context)).toEqual([
            undefined,
            [{ text: "one more thing" }],
          ]);
          expect(await of("model_called", "draft")).toHaveLength(2);
          expect(state.cost.totalUsdMicros).toBe(3 * CALL_COST);
          expect(state.outputs.draft).toEqual({ text: "New draft" });
          expect(await of("stage_completed", "draft")).toHaveLength(1);
          expect(state.currentStage).toBe("legal");
        }));

      test("a signal that sends a message gate back to drafting wins over the approval being written: nothing is sent", () =>
        race(async (context) => {
          const { first, before, runId, of } = context;
          await atReview(first, runId);
          before(writes("gate_decided"), () => signal(context, "redraft"));
          await expect(first.engine.decide(runId, "review", approve)).rejects.toBeInstanceOf(
            GateNotOpenError,
          );
          const { state } = await first.engine.getView(runId);
          expect(state.currentStage).toBe("draft");
          expect(state.status).toBe("running");
          expect(await of("gate_decided")).toHaveLength(1); // only the legal one
          expect(first.effects.published).toHaveLength(0);
        }));

      test("an unrelated write between reading and writing refuses no decision, resume, step or failure", async () => {
        for (const moment of [
          "stage_started",
          "gate_opened",
          "gate_decided",
          "stage_failed",
          "intervention_requested",
          "resumed",
        ] as const)
          await race(async (context) => {
            const { first, before, runId } = context;
            const bad = { text: `has ${FORBIDDEN}` };
            first.provider.script(resolved({ notes: "n", secret: "s" }), bad, bad);
            before(writes(moment), () => claim(context));
            const stuck = await start(first, runId);
            expect(stuck.status).toBe("needs_intervention");
            const resumed = await first.engine.resume(runId, { by: "ops" });
            expect(resumed.currentStage).toBe("legal");
            const decided = await first.engine.decide(runId, "legal", approve);
            expect(decided.currentStage).toBe("review");
            expect(decided.owner).toBe("ana");
          });
      });

      test("every attempt of an action gets the same idempotency key, in any process", () =>
        race(async (context) => {
          const { first, other, before, runId } = context;
          const keys: string[] = [];
          first.effects.onPublish = (key) => {
            keys.push(key);
            if (keys.length === 1) throw new Error("the external system timed out");
          };
          await atReview(first, runId);
          // The second attempt does it, and the process dies before the result reaches the log.
          before(writes("action_executed"), () => {
            throw new Error("the database went away");
          });
          await expect(first.engine.decide(runId, "review", approve)).rejects.toThrow(
            /database went away/,
          );
          await buildHarness(other.store, {}, { effects: first.effects }).engine.resume(runId, {
            by: "ops",
          });
          expect(keys).toHaveLength(3);
          expect(new Set(keys).size).toBe(1);
          expect(keys[0]).toContain(runId);
        }));

      test("a new approval gets a new idempotency key: the revoked attempt's key is never reused", () =>
        race(async (context) => {
          const { first, runId } = context;
          const keys: string[] = [];
          let failing = true;
          first.effects.onPublish = (key) => {
            keys.push(key);
            if (failing) throw new Error("refused");
          };
          await atReview(first, runId);
          const stuck = await first.engine.decide(runId, "review", approve);
          expect(stuck.status).toBe("needs_intervention");
          failing = false;
          const { state: held } = await first.engine.signal(runId, {
            name: "revoke",
            key: "k",
            payload: {},
          });
          await first.engine.resume(runId, {
            by: "ops",
            heldSignal: { choice: "apply", seq: held.heldRewind?.seq as number },
          });
          await first.engine.decide(runId, "legal", approve);
          await first.engine.decide(runId, "review", approve);
          expect(first.effects.published).toHaveLength(1);
          expect(keys).toHaveLength(3);
          expect(keys[0]).toBe(keys[1] as string);
          expect(keys[2]).not.toBe(keys[0]);
        }));

      test("a decision names the opening it was taken on: a gate reopened with other content refuses it", () =>
        race(async (context) => {
          const { first, runId, of } = context;
          const seen = (await atReview(first, runId)).pendingGate?.seq as number;
          first.provider.script({ text: "New draft" });
          await first.engine.signal(runId, { name: "redraft", key: "k1", payload: {} });
          await first.engine.decide(runId, "legal", approve);
          await expect(
            first.engine.decide(runId, "review", approve, { requestSeq: seen }),
          ).rejects.toBeInstanceOf(GateNotOpenError);
          expect(await of("gate_decided")).toHaveLength(2); // the two legal ones
          const { state } = await first.engine.getView(runId);
          expect(state.pendingGate?.gate).toBe("review");
          const sent = await first.engine.decide(runId, "review", approve, {
            requestSeq: state.pendingGate?.seq as number,
          });
          expect(sent.currentStage).toBe("release");
          expect(first.effects.published).toEqual(["New draft"]);
        }));

      test("a version changed between reading and writing refuses the decision: the person looks again", () =>
        race(async (context) => {
          const { first, other, before, runId, of } = context;
          await atReview(first, runId);
          before(writes("gate_decided"), () =>
            other.engine.changeVersion(runId, { version: "v2", by: "ops" }),
          );
          await expect(first.engine.decide(runId, "review", approve)).rejects.toBeInstanceOf(
            GateNotOpenError,
          );
          expect(await of("gate_decided")).toHaveLength(1);
        }));

      test("a version changed after the gate opened refuses a decision taken before it", () =>
        scenario({}, async (harness, runId) => {
          const shown = await atReview(harness, runId);
          const changed = await harness.engine.changeVersion(runId, { version: "v2", by: "ops" });
          await expect(
            harness.engine.decide(runId, "review", approve, {
              requestSeq: shown.pendingGate?.seq as number,
            }),
          ).rejects.toBeInstanceOf(GateNotOpenError);
          const state = await harness.engine.decide(runId, "review", approve, {
            requestSeq: changed.pendingGate?.seq as number,
          });
          expect(state.currentStage).toBe("release");
        }));

      test("an answer overtaken by another never lands on the question that came next", () =>
        race(async (context) => {
          const { first, before, runId } = context;
          const { store } = context.other;
          const question = {
            outcome: "needs_decision",
            request: {
              kind: "choice",
              question: "Which path?",
              options: [
                { id: "a", label: "Fast", consequences: "Riskier.", recommended: true },
                { id: "b", label: "Slow", consequences: "Costlier." },
              ],
            },
          };
          const pick = (by: string) => ({ decision: "choose", decidedBy: by, selection: ["a"] });
          first.provider.script(question);
          await start(first, runId);
          const winner = buildHarness(store, {}, { effects: first.effects });
          winner.provider.script(question);
          before(writes("decision_answered"), () => winner.engine.answer(runId, pick("winner")));
          await expect(first.engine.answer(runId, pick("late"))).rejects.toBeInstanceOf(
            DecisionAlreadyAnsweredError,
          );
          const answers = (await store.load(runId)).filter(
            (event) => event.type === "decision_answered",
          );
          expect(answers).toMatchObject([{ decision: { decidedBy: "winner" } }]);
        }));

      test("the rework limit is written with the decision: a run is never left going past it", () =>
        race(async (context) => {
          const between = interleavedStore(context.other.store);
          const limited = buildHarness(between.store, {
            policy: { maxReworkRounds: { review: 0 } },
          });
          const runId = context.runId;
          await atReview(limited, runId);
          between.before(writes("intervention_requested"), () => {
            throw new Error("the database went away");
          });
          const change = {
            decision: "request_changes",
            decidedBy: "reviewer",
            instruction: "Shorter.",
          };
          await expect(limited.engine.decide(runId, "review", change)).rejects.toThrow(
            /database went away/,
          );
          const { state } = await limited.engine.getView(runId);
          expect(state.status).toBe("waiting_gate");
          expect(state.currentStage).toBe("review");
        }));

      test("a late record is accepted only for a stage that did start (reducer)", () =>
        race(async ({ first, other, runId }) => {
          await atReview(first, runId);
          const log = await other.store.load(runId);
          const state = reduceEvents(first.workflow, log);
          const late: EventPayload[] = [
            {
              type: "model_called",
              stage: "publish",
              attempt: 1,
              model: PRICED,
              inputTokens: 1,
              outputTokens: 1,
              costUsdMicros: 1,
              isLate: true,
            },
            { type: "action_executed", stage: "ship", action: "ship", result: {}, isLate: true },
          ];
          for (const payload of late)
            await expect(
              appendValidated(first.workflow, other.store, runId, [payload], state),
            ).rejects.toBeInstanceOf(InvariantError);
          expect(await other.store.load(runId)).toHaveLength(log.length);
        }));
    });

    // ---- order ----
    test("order is fixed: a stage cannot be skipped, reordered or completed twice, and nothing invalid is stored", () =>
      scenario({}, async (harness, runId) => {
        const state = await start(harness, runId);
        expect(state.currentStage).toBe("legal");
        const illegal: EventPayload[] = [
          { type: "stage_started", stage: "analyze", attempt: 1 },
          { type: "stage_completed", stage: "publish", output: {} },
          { type: "stage_started", stage: "ship", attempt: 1 },
          { type: "gate_opened", gate: "release" },
          { type: "stage_completed", stage: "analyze", output: {} },
        ];
        const before = (await harness.store.load(runId)).length;
        for (const payload of illegal)
          await expect(
            appendValidated(harness.workflow, harness.store, runId, [payload], state),
          ).rejects.toBeInstanceOf(InvariantError);
        expect(await harness.store.load(runId)).toHaveLength(before);
      }));

    test("a full run completes the stages in the declared order", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        await harness.engine.decide(runId, "review", approve);
        const done = await harness.engine.decide(runId, "release", approve);
        expect(done.status).toBe("done");
        expect(done.currentStage).toBe("done");
        const { events } = await harness.engine.getView(runId);
        expect(
          events.flatMap((event) => (event.type === "stage_completed" ? [event.stage] : [])),
        ).toEqual(["analyze", "draft", "publish", "ship"]);
        expect(
          events.flatMap((event) => (event.type === "gate_decided" ? [event.gate] : [])),
        ).toEqual(["legal", "review", "release"]);
        expect(events.map((event) => event.seq)).toEqual(events.map((_, index) => index + 1));
      }));

    test("a second start of the same run is refused and a missing run says so", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        await expect(start(harness, runId)).rejects.toBeInstanceOf(RunAlreadyExistsError);
        await expect(harness.engine.advance(uniqueRun("none"))).rejects.toMatchObject({
          code: "run_not_found",
        });
      }));

    test("stage order (reducer): an event for a stage that is not the current one is refused, so nothing is skipped or reordered", () =>
      scenario({}, async (harness, runId) => {
        const paused = await start(harness, runId);
        expect(paused.currentStage).toBe("legal");
        // Forged as running, so only the stage check can refuse these.
        const state = { ...paused, status: "running" } as WorkflowState<RefInput>;
        const at = { runId, seq: state.lastSeq + 1, at: "2026-01-01T00:00:00.000Z" };
        for (const payload of [
          { type: "stage_started", stage: "draft", attempt: 1 },
          { type: "stage_completed", stage: "analyze", output: {} },
          { type: "gate_opened", gate: "review" },
        ] as const)
          expect(() =>
            applyEvent(
              harness.workflow,
              state as WorkflowState<RefInput>,
              { ...payload, ...at } as WorkflowEvent,
            ),
          ).toThrow(InvariantError);
      }));

    // ---- actions and approvals ----
    test("approval layer 1 (reducer): an action stage cannot start, run or complete without its gate's approval", () =>
      scenario({}, async (harness, runId) => {
        const state = (await atReview(harness, runId)) as WorkflowState<RefInput>;
        const forged: WorkflowState<RefInput> = {
          ...state,
          status: "running",
          currentStage: "publish",
        };
        const attempts: WorkflowEvent[] = [
          { type: "stage_started", stage: "publish", attempt: 1 },
          { type: "action_executed", stage: "publish", action: "x", result: {} },
          { type: "stage_completed", stage: "publish", output: {} },
        ].map(
          (payload) =>
            ({
              ...payload,
              runId,
              seq: state.lastSeq + 1,
              at: "2026-01-01T00:00:00.000Z",
            }) as WorkflowEvent,
        );
        for (const event of attempts)
          expect(() => applyEvent(harness.workflow, forged, event)).toThrow(ApprovalRequiredError);
        expect(harness.effects.published).toEqual([]);
      }));

    test("approval layer 2 (executor): calling the action directly does nothing without its gate's approval", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        await expect(harness.engine.executeAction(runId, "publish")).rejects.toBeInstanceOf(
          ApprovalRequiredError,
        );
        await expect(harness.engine.executeAction(runId, "ship")).rejects.toBeInstanceOf(
          ApprovalRequiredError,
        );
        expect(harness.effects).toEqual({ published: [], shipped: [] });
        // The approval of one gate does not unlock the action behind another.
        await harness.engine.decide(runId, "review", approve);
        expect(harness.effects.published).toHaveLength(1);
        await expect(harness.engine.executeAction(runId, "ship")).rejects.toBeInstanceOf(
          ApprovalRequiredError,
        );
        expect(harness.effects.shipped).toEqual([]);
      }));

    test("an action runs once: the executor cannot run it again after it completed", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        await harness.engine.decide(runId, "review", approve);
        await expect(harness.engine.executeAction(runId, "publish")).rejects.toBeInstanceOf(
          InvariantError,
        );
        expect(harness.effects.published).toHaveLength(1);
      }));

    test("a requested change revokes the approval path of the review gate", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        const state = await harness.engine.decide(runId, "review", {
          decision: "request_changes",
          decidedBy: "reviewer",
          instruction: "Shorter.",
        });
        expect(state.approvals.review).toBeUndefined();
        expect(state.approvals.legal).toBeUndefined(); // inside the cleared range, so it needs a fresh decision too
        await expect(harness.engine.executeAction(runId, "publish")).rejects.toBeInstanceOf(
          ApprovalRequiredError,
        );
        expect(harness.effects.published).toEqual([]);
      }));

    test("an effect is performed once and the run goes on, whatever it returned", async () => {
      const { store, cleanup } = await setup();
      try {
        for (const result of [null, undefined, false, 0, ""]) {
          let performs = 0;
          const workflow = defineWorkflow({
            key: "empty_result",
            stages: [
              gateStage({ name: "review", decisions: { approve: { to: "continue" } } }),
              actionStage({
                name: "send",
                requires: "review",
                // The type asks for a record; code in plain JavaScript, or a cast, returns anything.
                perform: async () => (performs++, { action: "send", result: result as never }),
              }),
            ],
          });
          const engine = createWorkflowEngine({ workflow, store, provider: createFakeProvider() });
          const runId = uniqueRun("empty-result");
          await engine.start({ runId, input: {} });
          expect((await engine.decide(runId, "review", approve)).status).toBe("done");
          expect(performs).toBe(1);
        }
      } finally {
        await cleanup?.();
      }
    });

    test("an executor that lost the run executes no tool the model then asks for", async () => {
      const { store, cleanup } = await setup();
      try {
        const runId = uniqueRun("superseded-tool");
        let executions = 0;
        const workflow = defineWorkflow({
          key: "superseded_tool",
          stages: [
            agentStage({
              name: "write",
              system: "Write.",
              input: { schema: (value) => value, build: () => ({}) },
              output: { schema: (value) => value },
              tools: [
                {
                  name: "create_note",
                  description: "Creates a note.",
                  inputSchema: { type: "object" },
                  outputSchema: { type: "object" },
                  access: "public",
                  execute: async () => (executions++, {}),
                },
              ],
            }),
          ],
          signals: {
            redo: { payload: (value) => value, rules: [{ effects: [{ reopen: "write" }] }] },
          },
        });
        const provider: AiProvider = {
          defaultModel: PRICED,
          complete: async () => {
            // The run is handed over while the answer is on its way.
            await other.signal(runId, { name: "redo", key: "1", payload: {} });
            return {
              content: "",
              model: PRICED,
              inputTokens: 1,
              outputTokens: 1,
              toolCalls: [{ id: "1", name: "create_note", input: {} }],
            };
          },
        };
        const deps = { workflow, store, provider, pricing };
        const other = createWorkflowEngine({ ...deps, autoAdvance: false });
        const state = await createWorkflowEngine(deps).start({ runId, input: {} });
        expect(state).toMatchObject({ status: "running", currentStage: "write" });
        expect(executions).toBe(0);
        expect((await store.load(runId)).at(-1)).toMatchObject({
          type: "model_called",
          isLate: true,
        });
      } finally {
        await cleanup?.();
      }
    });

    test("an action whose result was logged is not performed again after a restart", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        await harness.engine.decide(runId, "review", approve);
        const events = await harness.store.load(runId);
        const cut = events.findIndex(
          (event) => event.type === "action_executed" && event.stage === "publish",
        );
        // A log cut right after the action was recorded, before the stage completed.
        const cutStore = createMemoryEventStore();
        await cutStore.append(runId, 0, events.slice(0, cut + 1).map(stripEnvelope));
        const fresh = buildHarness(cutStore, {}, { effects: harness.effects });
        await fresh.engine.resume(runId, { by: "ops" });
        expect(harness.effects.published).toHaveLength(1);
      }));

    // ---- gates ----
    test("a gate pauses the run at no cost, and a new engine continues exactly from the log", () =>
      scenario({}, async (harness, runId) => {
        const waiting = await start(harness, runId);
        expect(waiting.status).toBe("waiting_gate");
        const calls = harness.provider.calls.length;
        await harness.engine.advance(runId);
        await harness.engine.advance(runId);
        expect(harness.provider.calls).toHaveLength(calls);

        const second = buildHarness(harness.store);
        const afterDecision = await second.engine.decide(runId, "legal", approve);
        expect(afterDecision.currentStage).toBe("review");
        expect(second.provider.calls).toHaveLength(0); // earlier work came from the log, not from the model
        expect(afterDecision.outputs.analyze).toEqual(waiting.outputs.analyze);
        expect(afterDecision).toEqual(
          reduceEvents(harness.workflow, await harness.store.load(runId)) as never,
        );
      }));

    test("decisions are checked against the open gate and the declared transitions", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        await expect(harness.engine.decide(runId, "review", approve)).rejects.toBeInstanceOf(
          GateNotOpenError,
        );
        await expect(
          harness.engine.decide(runId, "legal", {
            decision: "reject",
            decidedBy: "r",
            comment: "no",
          }),
        ).rejects.toBeInstanceOf(DecisionNotAllowedError);
        await expect(
          harness.engine.decide(runId, "legal", { decision: "approve", decidedBy: " " }),
        ).rejects.toBeInstanceOf(DecisionInvalidError);
        expect((await harness.engine.getView(runId)).state.status).toBe("waiting_gate");
      }));

    test("request_changes goes back to the stage with the instruction and the previous output, and needs the instruction", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        await expect(
          harness.engine.decide(runId, "review", { decision: "request_changes", decidedBy: "r" }),
        ).rejects.toBeInstanceOf(DecisionInvalidError);
        harness.provider.script({ text: "Second draft." });
        const state = await harness.engine.decide(runId, "review", {
          decision: "request_changes",
          decidedBy: "reviewer",
          instruction: "Mention the deadline.",
        });
        expect(state.currentStage).toBe("legal");
        const [, redraft] = harness.requests("draft");
        expect(redraft?.input).toMatchObject({
          instruction: "Mention the deadline.",
          previousDraft: "A clean draft.",
        });
        expect(harness.effects.published).toEqual([]);
      }));

    test("an edit is validated, then becomes the approved output that the action receives", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        const edit = (text: string) =>
          harness.engine.decide(runId, "review", {
            decision: "edit",
            decidedBy: "r",
            editedOutput: { text },
          });
        const refused = await edit(`has ${FORBIDDEN}`).catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(DecisionInvalidError);
        expect((refused as DecisionInvalidError).violations).toEqual([
          { rule: "forbidden_word", detail: expect.any(String) },
        ]);
        expect(harness.effects.published).toEqual([]);
        await edit("Edited text.");
        expect(harness.effects.published).toEqual(["Edited text."]);
      }));

    test("a discard ends the run without effects", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        const state = await harness.engine.decide(runId, "review", {
          decision: "reject",
          decidedBy: "r",
          comment: "no",
        });
        expect(state.status).toBe("discarded");
        expect(harness.effects.published).toEqual([]);
        await expect(harness.engine.resume(runId, { by: "ops" })).rejects.toBeInstanceOf(
          NotResumableError,
        );
      }));

    test("too many reworks send the run to a person, state preserved", () =>
      scenario({ policy: { maxReworkRounds: { review: 1 } } }, async (harness, runId) => {
        await atReview(harness, runId);
        const change = {
          decision: "request_changes",
          decidedBy: "r",
          instruction: "again",
        } as const;
        await harness.engine.decide(runId, "review", change);
        await harness.engine.decide(runId, "legal", approve);
        const state = await harness.engine.decide(runId, "review", change);
        expect(state.status).toBe("needs_intervention");
        expect(state.intervention?.stage).toBe("draft");
        expect(state.outputs.analyze).toBeDefined();
      }));

    // ---- isolation ----
    test("a stage sees only its own input package: nothing another stage produced leaks into it", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        const [draft] = harness.requests("draft");
        expect(Object.keys(draft?.input ?? {})).toEqual(["summary"]);
        expect(
          JSON.stringify(harness.provider.calls.find((call) => call.schemaName === "draft")),
        ).not.toContain(SECRET_MARKER);
        const [analyze] = harness.requests("analyze");
        expect(analyze?.input).toEqual({ topic: "t" });
      }));

    test("a package with a field outside the stage's schema is refused before the model is called", () =>
      scenario({ leak: true }, async (harness, runId) => {
        const state = await start(harness, runId);
        expect(harness.requests("draft")).toHaveLength(0);
        const { events } = await harness.engine.getView(runId);
        expect(events.find((event) => event.type === "stage_failed")).toMatchObject({
          stage: "draft",
          kind: "input_error",
        });
        expect(state.status).toBe("needs_intervention");
      }));

    // ---- checks, retry, intervention ----
    test("a failed check is a failed attempt of the same stage, and its violations reach the next attempt", () =>
      scenario({}, async (harness, runId) => {
        harness.provider.script(
          resolved({ notes: "n", secret: "s" }),
          { text: `bad ${FORBIDDEN}` },
          { text: "good" },
        );
        const state = await start(harness, runId);
        expect(state.currentStage).toBe("legal");
        const [first, second] = harness.requests("draft");
        expect(first?.input.violations).toBeUndefined();
        expect(second?.input.violations).toEqual([
          { rule: "forbidden_word", detail: expect.any(String) },
        ]);
        const { events } = await harness.engine.getView(runId);
        expect(events.filter((event) => event.type === "stage_failed")).toHaveLength(1);
        expect(
          events
            .filter((event) => event.type === "stage_started" && event.stage === "draft")
            .map((event) => (event as { attempt: number }).attempt),
        ).toEqual([1, 2]);
      }));

    test("exhausted retries go to a person with the state preserved; nothing runs on its own; resume continues from the stage", () =>
      scenario({}, async (harness, runId) => {
        harness.provider.script(
          resolved({ notes: "n", secret: "s" }),
          "not json",
          "still not json",
        );
        const state = await start(harness, runId);
        expect(state.status).toBe("needs_intervention");
        expect(state.currentStage).toBe("draft");
        expect(state.outputs.analyze).toBeDefined();
        const calls = harness.provider.calls.length;
        await harness.engine.advance(runId);
        expect(harness.provider.calls).toHaveLength(calls);
        const resumed = await harness.engine.resume(runId, { by: "operator" });
        expect(resumed.currentStage).toBe("legal");
        expect(harness.requests("analyze")).toHaveLength(1); // not paid twice
      }));

    test("a provider that throws counts as a failed attempt too", () =>
      scenario({}, async (harness, runId) => {
        harness.provider.script(new AiProviderError("unavailable"), () => {
          throw new Error("boom");
        });
        const state = await start(harness, runId);
        expect(state.status).toBe("needs_intervention");
        expect(state.intervention?.stage).toBe("analyze");
      }));

    test("a crash between steps is recovered by resume without repeating finished stages", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        const events = await harness.store.load(runId);
        const cut = events.findIndex(
          (event) => event.type === "stage_completed" && event.stage === "analyze",
        );
        const cutStore = createMemoryEventStore();
        await cutStore.append(runId, 0, events.slice(0, cut + 1).map(stripEnvelope));
        const recovered = buildHarness(cutStore);
        const state = await recovered.engine.resume(runId, { by: "operator" });
        expect(state.currentStage).toBe("legal");
        expect(recovered.provider.calls.map((call) => call.schemaName)).toEqual(["draft"]);
      }));

    // ---- cost ----
    test("every model call is logged with its tokens and cost, and the run's cost is their sum", () =>
      scenario({}, async (harness, runId) => {
        const state = await start(harness, runId);
        const { events } = await harness.engine.getView(runId);
        const calls = events.filter((event) => event.type === "model_called");
        expect(calls).toHaveLength(2);
        expect(calls[0]).toMatchObject({
          stage: "analyze",
          model: PRICED,
          inputTokens: 1000,
          outputTokens: 500,
          costUsdMicros: CALL_COST,
        });
        expect(state.cost).toMatchObject({
          calls: 2,
          totalUsdMicros: 2 * CALL_COST,
          byStage: { analyze: CALL_COST, draft: CALL_COST },
        });
      }));

    test("the run budget pauses before the call that would pass it; resume needs enough extra, then continues", () =>
      scenario({ policy: { budgets: { runUsdMicros: CALL_COST } } }, async (harness, runId) => {
        const state = await start(harness, runId);
        expect(state.status).toBe("paused_budget");
        expect(state.currentStage).toBe("draft");
        expect(harness.provider.calls).toHaveLength(1);
        const { events } = await harness.engine.getView(runId);
        expect(events.find((event) => event.type === "budget_exceeded")).toMatchObject({
          scope: "run",
          stage: "draft",
        });
        await expect(harness.engine.resume(runId, { by: "ops" })).rejects.toBeInstanceOf(
          BudgetStillExceededError,
        );
        const resumed = await harness.engine.resume(runId, {
          by: "ops",
          extraBudgetUsdMicros: 1_000_000,
        });
        expect(resumed.currentStage).toBe("legal");
        expect(harness.requests("analyze")).toHaveLength(1);
      }));

    test("a stage that keeps failing runs into its own stage budget", () =>
      scenario(
        {
          policy: {
            maxStageAttempts: 5,
            budgets: { runUsdMicros: 1_000_000, stageUsdMicros: 3000 },
          },
        },
        async (harness, runId) => {
          harness.provider.script("not json");
          const state = await start(harness, runId);
          expect(state.status).toBe("paused_budget");
          expect(harness.requests("analyze")).toHaveLength(1);
          expect(
            (await harness.engine.getView(runId)).events.find(
              (event) => event.type === "budget_exceeded",
            ),
          ).toMatchObject({
            scope: "stage",
            stage: "analyze",
          });
        },
      ));

    test("the cost ledger is an extra guard: a refusal pauses the run, and it resumes once the ledger allows", () =>
      scenario({ ledger: true }, async (harness, runId) => {
        await harness.ledger.ensure("conformance", {
          enabled: true,
          monthlyCeilingUsdMicros: 1_000_000,
          scopeCeilingUsdMicros: 1_000_000,
          subjectHourlyLimit: 100,
          subjectDailyLimit: 100,
        });
        await harness.ledger.update("conformance", { enabled: false });
        const state = await start(harness, runId);
        expect(state.status).toBe("paused_budget");
        expect(state.pause?.scope).toBe("ledger");
        expect(harness.provider.calls).toHaveLength(0);
        await harness.ledger.update("conformance", { enabled: true });
        const resumed = await harness.engine.resume(runId, { by: "ops" });
        expect(resumed.currentStage).toBe("legal");
        expect(await harness.ledger.monthSpentMicros("conformance")).toBe(2 * CALL_COST);
      }));

    // ---- signals ----
    test("a signal with an undeclared name or a bad payload is refused before anything is written", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        const before = (await harness.store.load(runId)).length;
        await expect(
          harness.engine.signal(runId, { name: "nope", key: "1", payload: {} }),
        ).rejects.toBeInstanceOf(UnknownSignalError);
        await expect(
          harness.engine.signal(runId, {
            name: "customer_replied",
            key: "1",
            payload: { text: 5 },
          }),
        ).rejects.toBeInstanceOf(SignalInvalidError);
        expect(await harness.store.load(runId)).toHaveLength(before);
      }));

    test("a repeated signal (same name and key) is applied once, however often it arrives", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        const send = () =>
          harness.engine.signal(runId, {
            name: "customer_replied",
            key: "msg-1",
            payload: { text: "hello" },
          });
        const first = await send();
        const eventsAfterFirst = (await harness.store.load(runId)).length;
        const second = await send();
        const [third, fourth] = await Promise.all([send(), send()]);
        expect(first.duplicate).toBe(false);
        expect([second.duplicate, third.duplicate, fourth.duplicate]).toEqual([true, true, true]);
        expect(await harness.store.load(runId)).toHaveLength(eventsAfterFirst);
        expect(
          (await harness.store.load(runId)).filter((event) => event.type === "signal_received"),
        ).toHaveLength(1);
        // The reducer alone also applies a delivery of the same key once (a writer racing the engine's check).
        const log = await harness.store.load(runId);
        const received = log.find((event) => event.type === "signal_received");
        if (!received) throw new Error("the signal was not logged");
        const replayed = reduceEvents(harness.workflow, [
          ...log,
          { ...received, seq: log.length + 1 },
        ]);
        expect(replayed?.context).toEqual(reduceEvents(harness.workflow, log)?.context);
      }));

    test("a signal while a gate is paused reopens the stage, attaches its context to that stage's input and asks for a fresh decision", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        harness.provider.script({ text: "Draft after the reply." });
        const { state } = await harness.engine.signal(runId, {
          name: "customer_replied",
          key: "msg-2",
          payload: { text: "One more thing" },
        });
        expect(state.currentStage).toBe("legal");
        expect(state.status).toBe("waiting_gate");
        expect(state.approvals.legal).toBeUndefined();
        const redraft = harness.requests("draft").at(-1);
        expect(redraft?.input.context).toEqual([{ text: "One more thing" }]);
        expect(harness.effects.published).toEqual([]);
        // The context was consumed by that stage: a later redraft does not see it again.
        harness.provider.script({ text: "Third draft." });
        await harness.engine.decide(runId, "legal", approve);
        await harness.engine.decide(runId, "review", {
          decision: "request_changes",
          decidedBy: "r",
          instruction: "x",
        });
        expect(harness.requests("draft").at(-1)?.input.context).toBeUndefined();
      }));

    test("a signal can invalidate an approved gate before any action ran behind it, and never after", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        const early = await harness.engine.signal(runId, {
          name: "revoke",
          key: "r1",
          payload: {},
        });
        expect(early.state.currentStage).toBe("legal");
        expect(early.state.status).toBe("waiting_gate");
        expect(early.state.approvals.legal).toBeUndefined();
        // Nothing can skip the gate: its approval is needed again.
        await expect(harness.engine.executeAction(runId, "publish")).rejects.toBeInstanceOf(
          ApprovalRequiredError,
        );

        await harness.engine.decide(runId, "legal", approve);
        await harness.engine.decide(runId, "review", approve);
        expect(harness.effects.published).toHaveLength(1);
        const late = await harness.engine.signal(runId, { name: "revoke", key: "r2", payload: {} });
        expect(late.state.currentStage).toBe("release"); // publish already ran: it cannot be undone, so the signal is only logged
        expect(late.state.approvals.legal).toBeDefined();
      }));

    test("a signal that arrives after the run is done is logged and changes nothing", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        await harness.engine.decide(runId, "review", approve);
        const done = await harness.engine.decide(runId, "release", approve);
        const result = await harness.engine.signal(runId, {
          name: "customer_replied",
          key: "late",
          payload: { text: "hi" },
        });
        expect(result.duplicate).toBe(false);
        expect(result.state.status).toBe("done");
        expect({ ...result.state, lastSeq: 0, signalKeys: {} }).toEqual({
          ...done,
          lastSeq: 0,
          signalKeys: {},
        });
        expect((await harness.store.load(runId)).at(-1)?.type).toBe("signal_received");
      }));

    test("a signal while the run is paused for budget keeps the pause, and does not skip ahead", () =>
      scenario({ policy: { budgets: { runUsdMicros: CALL_COST } } }, async (harness, runId) => {
        await start(harness, runId);
        const { state } = await harness.engine.signal(runId, {
          name: "customer_replied",
          key: "p1",
          payload: { text: "hey" },
        });
        expect(state.status).toBe("paused_budget");
        expect(state.currentStage).toBe("draft");
        expect(state.context).toHaveLength(1);
      }));

    // ---- typed requests, decisions and outcomes ----
    test("a gate stores its typed request in the log and validates every decision against it", () =>
      scenario({}, async (harness, runId) => {
        const state = await atReview(harness, runId);
        expect(state.requests.review).toEqual({ kind: "message_preview", text: "A clean draft." });
        const { events } = await harness.engine.getView(runId);
        expect(
          events.find((event) => event.type === "gate_opened" && event.gate === "review"),
        ).toMatchObject({
          request: { kind: "message_preview", text: "A clean draft." },
        });
        const edit = { decision: "edit", decidedBy: "r" } as const;
        await expect(
          harness.engine.decide(runId, "review", { ...edit, editedOutput: {} }),
        ).rejects.toBeInstanceOf(DecisionInvalidError);
        await expect(
          harness.engine.decide(runId, "review", { decision: "approve_all", decidedBy: "r" }),
        ).rejects.toBeInstanceOf(DecisionNotAllowedError);
        expect((await harness.engine.getView(runId)).state.status).toBe("waiting_gate");
        await harness.engine.decide(runId, "review", approve);
        const decided = (await harness.store.load(runId)).find(
          (event) => event.type === "gate_decided" && event.gate === "review",
        );
        expect(decided).toMatchObject({ decision: { decision: "approve", decidedBy: "reviewer" } });
        expect((await harness.engine.getView(runId)).state.requests.review).toBeUndefined();
      }));

    test("a critical action nobody recommends never opens the gate: the reason is logged and the run takes the declared path", () =>
      scenario({}, async (harness, runId) => {
        await harness.engine.start({ runId, input: { topic: "t", recommend: "reject" } });
        await harness.engine.decide(runId, "legal", approve);
        const state = await harness.engine.decide(runId, "review", approve);
        expect(state.status).toBe("discarded");
        expect(harness.effects.shipped).toEqual([]);
        const { events } = await harness.engine.getView(runId);
        expect(events.find((event) => event.type === "gate_bypassed")).toMatchObject({
          gate: "release",
          reason: "The reviewer's call.",
          request: { kind: "critical_action", recommendation: { verdict: "reject" } },
        });
        expect(
          events.some((event) => event.type === "gate_opened" && event.gate === "release"),
        ).toBe(false);
        await expect(harness.engine.decide(runId, "release", approve)).rejects.toBeInstanceOf(
          GateNotOpenError,
        );
      }));

    test("a stage that needs a decision waits with a typed question; the answer is validated against it and the stage runs again with it", () =>
      scenario({}, async (harness, runId) => {
        const question = {
          kind: "choice",
          question: "Which path?",
          options: [
            { id: "a", label: "Fast", consequences: "Cheaper, riskier.", recommended: true },
            { id: "b", label: "Slow", consequences: "Safer, costs more." },
          ],
        };
        harness.provider.script({ outcome: "needs_decision", request: question });
        const waiting = await start(harness, runId);
        expect(waiting.status).toBe("waiting_decision");
        expect(waiting.pendingDecision).toEqual({
          stage: "analyze",
          request: question,
          seq: waiting.lastSeq,
        });
        const calls = harness.provider.calls.length;
        await harness.engine.advance(runId);
        expect(harness.provider.calls).toHaveLength(calls); // a pending question costs nothing
        await expect(harness.engine.decide(runId, "legal", approve)).rejects.toBeInstanceOf(
          GateNotOpenError,
        );
        await expect(
          harness.engine.answer(runId, { decision: "choose", decidedBy: "r", selection: ["zzz"] }),
        ).rejects.toBeInstanceOf(DecisionInvalidError);
        await expect(
          harness.engine.answer(runId, {
            decision: "choose",
            decidedBy: "r",
            selection: ["a", "b"],
          }),
        ).rejects.toBeInstanceOf(DecisionInvalidError); // not a multiple choice
        const answered = await harness.engine.answer(runId, {
          decision: "choose",
          decidedBy: "r",
          selection: ["b"],
        });
        expect(answered.currentStage).toBe("legal");
        expect(harness.requests("analyze").at(-1)?.input).toEqual({ topic: "t", answer: ["b"] });
        const { events } = await harness.engine.getView(runId);
        expect(events.find((event) => event.type === "decision_answered")).toMatchObject({
          decision: { decision: "choose", selection: ["b"] },
        });
        await expect(
          harness.engine.answer(runId, { decision: "choose", decidedBy: "r", selection: ["b"] }),
        ).rejects.toBeInstanceOf(DecisionNotOpenError);
      }));

    test("an answer names the question it answers: the first answer wins, a repeat or a stale one is refused with a typed error, and another engine continues without repeating work", () =>
      scenario({}, async (harness, runId) => {
        const question = {
          kind: "choice",
          question: "Which path?",
          options: [
            { id: "a", label: "Fast", consequences: "Cheaper, riskier.", recommended: true },
            { id: "b", label: "Slow", consequences: "Safer, costs more." },
          ],
        };
        harness.provider.script({ outcome: "needs_decision", request: question });
        const waiting = await start(harness, runId);
        const requestSeq = waiting.pendingDecision?.seq as number;
        const answer = (by: string, option: string, seq = requestSeq) =>
          harness.engine.answer(
            runId,
            { decision: "choose", decidedBy: by, selection: [option] },
            { requestSeq: seq },
          );
        await expect(answer("r", "a", requestSeq + 7)).rejects.toBeInstanceOf(DecisionNotOpenError);
        await expect(answer("r", "zzz")).rejects.toBeInstanceOf(DecisionInvalidError);
        await expect(answer(" ", "a")).rejects.toBeInstanceOf(DecisionInvalidError); // who answered must be known
        await expect(
          harness.engine.answer(runId, { decision: "approve", decidedBy: "r" }, { requestSeq }),
        ).rejects.toBeInstanceOf(DecisionInvalidError); // a choice takes "choose" or "reject", nothing else
        // Two engines over the same log (two workers): the store's check lets only one append.
        const rival = buildHarness(harness.store);
        const outcomes = await Promise.allSettled([
          answer("first", "a"),
          rival.engine.answer(
            runId,
            { decision: "choose", decidedBy: "second", selection: ["b"] },
            { requestSeq },
          ),
        ]);
        expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
        const refused = outcomes.find((outcome) => outcome.status === "rejected") as
          | PromiseRejectedResult
          | undefined;
        expect(refused?.reason).toBeInstanceOf(DecisionAlreadyAnsweredError);
        const { events } = await harness.engine.getView(runId);
        const answers = events.filter((event) => event.type === "decision_answered");
        expect(answers).toHaveLength(1);
        expect(refused?.reason.answeredBy).toBe(
          (answers[0] as { decision: { decidedBy: string } }).decision.decidedBy,
        );
        await expect(answer("third", "a")).rejects.toBeInstanceOf(DecisionAlreadyAnsweredError);
        const calls = harness.provider.calls.length;
        const other = buildHarness(harness.store);
        const state = await other.engine.advance(runId);
        expect(state.currentStage).toBe("legal");
        expect(harness.provider.calls).toHaveLength(calls);
        expect(other.provider.calls).toHaveLength(0);
        await expect(
          harness.engine.answer(runId, { decision: "choose", decidedBy: "r", selection: ["a"] }),
        ).rejects.toBeInstanceOf(DecisionNotOpenError);
      }));

    test("a stage blocked on something only an outsider has ends in the intervention queue with the question and what was tried", () =>
      scenario({}, async (harness, runId) => {
        harness.provider.script({
          outcome: "blocked_external",
          question: "Which account number is the right one?",
          evidence: ["Two accounts match the name."],
          attempted: ["Searched by name", "Searched by tax id"],
        });
        const state = await start(harness, runId);
        expect(state.status).toBe("needs_intervention");
        expect(state.intervention).toMatchObject({
          stage: "analyze",
          cause: "blocked_external",
          blocked: {
            question: "Which account number is the right one?",
            evidence: ["Two accounts match the name."],
            attempted: ["Searched by name", "Searched by tax id"],
          },
        });
        expect(harness.provider.calls).toHaveLength(1); // blocked is an answer, not a failure: no retry
      }));

    test("an outcome the stage did not declare is an invalid answer, and exhausted retries carry the attempts that were made", () =>
      scenario({}, async (harness, runId) => {
        harness.provider.script("not json", { outcome: "dancing" });
        const state = await start(harness, runId);
        expect(state.status).toBe("needs_intervention");
        expect(state.intervention?.cause).toBe("retries_exhausted");
        expect(state.intervention?.history.map((entry) => [entry.attempt, entry.kind])).toEqual([
          [1, "invalid_output"],
          [2, "invalid_output"],
        ]);
      }));

    // ---- owner ----
    test("a run has no owner at first; assigning records who held it before and who holds it now, and changes nothing else", () =>
      scenario({}, async (harness, runId) => {
        const waiting = await atReview(harness, runId);
        expect(waiting.owner).toBeNull();
        const claimed = await harness.engine.assign(runId, { to: "ana", by: "ana" });
        expect(claimed.owner).toBe("ana");
        const passed = await harness.engine.assign(runId, { to: "bia", by: "ana" });
        const released = await harness.engine.assign(runId, { to: null, by: "bia" });
        expect(passed.owner).toBe("bia");
        expect(released.owner).toBeNull();
        const { events, state } = await harness.engine.getView(runId);
        expect(
          events.flatMap((event) =>
            event.type === "owner_changed" ? [[event.from, event.to, event.by]] : [],
          ),
        ).toEqual([
          [null, "ana", "ana"],
          ["ana", "bia", "ana"],
          ["bia", null, "bia"],
        ]);
        expect({ ...released, owner: waiting.owner, lastSeq: 0 }).toEqual({
          ...waiting,
          lastSeq: 0,
        });
        expect(state.owner).toBeNull();
      }));

    test("the owner is rebuilt from the log and a finished or discarded run still changes hands", () =>
      scenario({}, async (harness, runId) => {
        await atReview(harness, runId);
        await harness.engine.decide(runId, "review", approve);
        const done = await harness.engine.decide(runId, "release", approve);
        expect(done.status).toBe("done");
        const assigned = await harness.engine.assign(runId, { to: "ana", by: "lead" });
        expect(assigned.owner).toBe("ana");
        expect(assigned.status).toBe("done");
        expect(reduceEvents(harness.workflow, await harness.store.load(runId))?.owner).toBe("ana");

        const discardedId = uniqueRun("run");
        await atReview(harness, discardedId);
        const discarded = await harness.engine.decide(discardedId, "review", {
          decision: "reject",
          decidedBy: "r",
          comment: "no",
        });
        expect(discarded.status).toBe("discarded");
        expect((await harness.engine.assign(discardedId, { to: "bia", by: "lead" })).owner).toBe(
          "bia",
        );
      }));

    test("assigning to the current owner writes nothing", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        await harness.engine.assign(runId, { to: "ana", by: "ana" });
        const before = (await harness.store.load(runId)).length;
        const again = await harness.engine.assign(runId, { to: "ana", by: "someone-else" });
        expect(again.owner).toBe("ana");
        await harness.engine.assign(runId, { to: null, by: "ana" });
        const unchanged = await harness.engine.assign(runId, { to: null, by: "ana" });
        expect(unchanged.owner).toBeNull();
        expect(await harness.store.load(runId)).toHaveLength(before + 1);
      }));

    test("an expected owner that is not the current one is refused, says who holds the run and writes nothing", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        await harness.engine.assign(runId, { to: "ana", by: "ana" });
        const before = (await harness.store.load(runId)).length;
        const error = await harness.engine
          .assign(runId, { to: "bia", by: "bia", expectedOwner: null })
          .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(OwnerConflictError);
        expect((error as OwnerConflictError).currentOwner).toBe("ana");
        expect((error as OwnerConflictError).code).toBe("owner_conflict");
        expect(await harness.store.load(runId)).toHaveLength(before);
        const ok = await harness.engine.assign(runId, {
          to: "bia",
          by: "ana",
          expectedOwner: "ana",
        });
        expect(ok.owner).toBe("bia");
      }));

    test("two operators claiming the same run at once: exactly one wins, in one engine and across two engines", () =>
      scenario({}, async (harness, runId) => {
        await start(harness, runId);
        const sameEngine = await Promise.allSettled([
          harness.engine.assign(runId, { to: "ana", by: "ana", expectedOwner: null }),
          harness.engine.assign(runId, { to: "bia", by: "bia", expectedOwner: null }),
        ]);
        expect(sameEngine.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const loser = sameEngine.find((result) => result.status === "rejected");
        expect((loser as PromiseRejectedResult).reason).toBeInstanceOf(OwnerConflictError);

        const other = buildHarness(harness.store, {}, { effects: harness.effects });
        for (let round = 0; round < 5; round++) {
          const id = uniqueRun("run");
          await start(harness, id);
          const results = await Promise.allSettled([
            harness.engine.assign(id, { to: "ana", by: "ana", expectedOwner: null }),
            other.engine.assign(id, { to: "bia", by: "bia", expectedOwner: null }),
          ]);
          expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
          const lost = results.find((result) => result.status === "rejected");
          expect((lost as PromiseRejectedResult).reason).toBeInstanceOf(OwnerConflictError);
          const log = await harness.store.load(id);
          expect(log.filter((event) => event.type === "owner_changed")).toHaveLength(1);
        }
      }));

    test("assign validates who, never runs a step, and a missing run says so", () =>
      scenario({ autoAdvance: false }, async (harness, runId) => {
        await expect(harness.engine.assign(runId, { to: "ana", by: "ana" })).rejects.toBeInstanceOf(
          RunNotFoundError,
        );
        const started = await start(harness, runId);
        await expect(harness.engine.assign(runId, { to: "ana", by: " " })).rejects.toBeInstanceOf(
          InvariantError,
        );
        await expect(harness.engine.assign(runId, { to: "", by: "ana" })).rejects.toBeInstanceOf(
          InvariantError,
        );
        const assigned = await harness.engine.assign(runId, { to: "ana", by: "ana" });
        expect({ ...assigned, owner: started.owner, lastSeq: 0 }).toEqual({
          ...started,
          lastSeq: 0,
        });
        expect(assigned.status).toBe("running");
      }));

    // ---- observation ----
    test("subscribers see every stored event in order; a throwing subscriber never breaks the run", () =>
      scenario({}, async (harness, runId) => {
        const seen: WorkflowEvent[] = [];
        const stop = harness.engine.subscribe((event) => seen.push(event));
        harness.engine.subscribe(() => {
          throw new Error("observer bug");
        });
        await start(harness, runId);
        expect(seen.map((event) => event.seq)).toEqual(
          (await harness.store.load(runId)).map((event) => event.seq),
        );
        stop();
        const count = seen.length;
        await harness.engine.decide(runId, "legal", approve);
        expect(seen).toHaveLength(count);
      }));
  });
}

const stripEnvelope = (event: WorkflowEvent): EventPayload => {
  const { runId: _run, seq: _seq, at: _at, ...payload } = event;
  return payload as EventPayload;
};

export interface TranscriptStoreConformanceSetup {
  /** A store (empty or not: every test uses run ids and scopes of its own). Called once per test. */
  (): Promise<{ store: TranscriptStore; cleanup?(): Promise<void> }>;
}

/** The contract of a `TranscriptStore`: order, copies, one scope per run for good, and no reading across scopes. */
export function runTranscriptStoreConformance(
  name: string,
  setup: TranscriptStoreConformanceSetup,
  skip = false,
): void {
  const suite = skip ? describe.skip : describe;
  suite(`transcript store conformance: ${name}`, () => {
    async function withStore(body: (store: TranscriptStore) => Promise<void>) {
      const { store, cleanup } = await setup();
      try {
        await body(store);
      } finally {
        await cleanup?.();
      }
    }
    const context = { type: "context", context: { rules: "v1" } } as const;
    const label = { type: "label", name: "sent", value: true } as const;

    test("numbers the records from 1 in the order written and loads them back unchanged", () =>
      withStore(async (store) => {
        const scope = uniqueRun("scope");
        const runId = uniqueRun("order");
        const first = await store.append(scope, runId, [context, label]);
        expect(first.map((record) => record.seq)).toEqual([1, 2]);
        await store.append(scope, runId, [
          { type: "label", name: "later", value: { a: [1, null] } },
        ]);
        const loaded = await store.load(scope, runId);
        expect(loaded.map((record) => record.seq)).toEqual([1, 2, 3]);
        expect(loaded.map((record) => record.type)).toEqual(["context", "label", "label"]);
        expect(loaded[2]).toMatchObject({ runId, name: "later", value: { a: [1, null] } });
      }));

    test("what it returns are copies: changing them never changes the record", () =>
      withStore(async (store) => {
        const scope = uniqueRun("scope");
        const runId = uniqueRun("copy");
        const given = { type: "context", context: { rules: "v1" } } as const;
        const [written] = await store.append(scope, runId, [given]);
        (written as { context: { rules: string } }).context.rules = "changed";
        const [loaded] = await store.load(scope, runId);
        (loaded as { context: { rules: string } }).context.rules = "changed again";
        expect(((await store.load(scope, runId))[0] as { context: unknown }).context).toEqual({
          rules: "v1",
        });
      }));

    test("a run belongs to the scope of its first write for good: another scope writes and reads nothing", () =>
      withStore(async (store) => {
        const owner = uniqueRun("owner");
        const other = uniqueRun("other");
        const runId = uniqueRun("owned");
        await store.append(owner, runId, [context]);
        await expect(store.append(other, runId, [label])).rejects.toThrow(/another scope/);
        expect(await store.load(other, runId)).toEqual([]);
        expect(await store.load(owner, runId)).toHaveLength(1);
      }));

    test("lists the runs of one scope and never another's", () =>
      withStore(async (store) => {
        const mine = uniqueRun("mine");
        const theirs = uniqueRun("theirs");
        const a = uniqueRun("run");
        const b = uniqueRun("run");
        await store.append(mine, a, [context]);
        await store.append(theirs, b, [context]);
        expect(await store.listRunIds(mine)).toEqual([a]);
        expect(await store.listRunIds(theirs)).toEqual([b]);
      }));

    test("an empty write writes nothing", () =>
      withStore(async (store) => {
        const scope = uniqueRun("scope");
        const runId = uniqueRun("empty");
        expect(await store.append(scope, runId, [])).toEqual([]);
        expect(await store.load(scope, runId)).toEqual([]);
      }));

    test("concurrent writers to one run never lose or repeat a seq", () =>
      withStore(async (store) => {
        const scope = uniqueRun("scope");
        const runId = uniqueRun("race");
        await store.append(scope, runId, [context]);
        await Promise.all(
          Array.from({ length: 8 }, (_, index) =>
            store.append(scope, runId, [{ type: "label", name: `l${index}`, value: index }]),
          ),
        );
        const seqs = (await store.load(scope, runId)).map((record) => record.seq);
        expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      }));
  });
}
