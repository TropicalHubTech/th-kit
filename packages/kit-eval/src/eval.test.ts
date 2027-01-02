import { describe, expect, test } from "bun:test";
import {
  askForTools,
  createFakeProvider,
  createPricing,
  FALLBACK_PRICE,
} from "@tropicalhub/kit-ai";
import { defineTool } from "@tropicalhub/kit-tools";
import {
  agentStage,
  createMemoryEventStore,
  createMemoryTranscriptStore,
  createWorkflowEngine,
  defineWorkflow,
  listTranscripts,
} from "@tropicalhub/kit-workflow";
import {
  BaselineInfraError,
  checkJudgeStability,
  checklistGrader,
  closedGrader,
  casesFromTranscripts,
  createProposer,
  createSplit,
  decide,
  defineEval,
  EvalDeclarationError,
  extendSplit,
  hillclimb,
  JudgeIsTestedModelError,
  NoiseTooHighError,
  pastedText,
  renderComparison,
  replayStep,
  sameModel,
  type ReplayInput,
  runEval,
  ScopeMixError,
  splitOf,
  summarize,
  toJsonl,
  UndeclaredSurfaceError,
  UnstableJudgeError,
  type CaseReport,
  type EvalCase,
  type EvalSpec,
  type EvalStep,
  type Grader,
  type Proposer,
  type Surface,
} from "./index.ts";
import { createFakeJudge } from "./testing.ts";

// The models of these tests are invented: they are priced at the fallback.
const PRICING = createPricing({ fallback: FALLBACK_PRICE });

const SCOPE = "acme";
const usage = { inputTokens: 100, outputTokens: 10, costUsdMicros: 500 };

function makeCases(count: number, scope = SCOPE): EvalCase<{ n: number }, string>[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `case-${index}`,
    scope,
    input: { n: index },
    expected: index % 2 === 0 ? "us" : "customer",
  }));
}

const instructionSurface: Surface = {
  id: "instruction",
  kind: "instruction",
  current: "Answer.",
};

/** A step whose answer depends on the instruction: "good" fixes every case, "ok" fixes the even ones. */
const stepByInstruction: EvalStep<{ n: number }, string> = async (input, candidate) => {
  const text = (candidate.values.instruction as string | undefined) ?? "Answer.";
  const fixed = text.includes("good") || (text.includes("ok") && input.n % 2 === 0);
  return {
    output: JSON.stringify({
      ballWith: fixed ? (input.n % 2 === 0 ? "us" : "customer") : "unclear",
    }),
    model: "vendor/tested",
    usage,
  };
};

const ballGrader = closedGrader<{ n: number }, string, string>({
  parse: (output) => JSON.parse(output),
  pick: (parsed) => parsed.ballWith,
  values: ["us", "customer", "unclear"],
});

function declare(overrides: Partial<EvalSpec<{ n: number }, string, string>> = {}) {
  return defineEval<{ n: number }, string, string>({
    key: "ball",
    scope: SCOPE,
    cases: makeCases(10),
    step: stepByInstruction,
    grader: ballGrader,
    surfaces: [instructionSurface],
    objective: "quality",
    seed: "seed-1",
    ...overrides,
  });
}

describe("defineEval says what to fix", () => {
  test("a case of another scope never enters the eval", () => {
    expect(() =>
      declare({
        cases: [
          ...makeCases(4),
          ...makeCases(1, "globex").map((entry) => ({ ...entry, id: "other" })),
        ],
      }),
    ).toThrow(ScopeMixError);
  });

  test("refuses what is incomplete or ambiguous, with the fix", () => {
    expect(() => declare({ cases: [] })).toThrow(/add cases/);
    expect(() => declare({ cases: makeCases(1) })).toThrow(/at least two cases/);
    expect(() => declare({ surfaces: [] })).toThrow(/at least one surface/);
    expect(() => declare({ objective: "both" as never })).toThrow(/one per hillclimb/);
    expect(() =>
      declare({ surfaces: [{ id: "engine", kind: "engine" as never, current: "x" }] }),
    ).toThrow(/never surfaces/);
    expect(() =>
      declare({ surfaces: [{ id: "skill", kind: "skill_description", current: "x" }] }),
    ).toThrow(/where the skill is rendered/);
    expect(() =>
      declare({ cases: [{ ...makeCases(1)[0]!, hard: { why: " " } }, ...makeCases(3).slice(1)] }),
    ).toThrow(/say why/);
    expect(() => declare({ seed: "" })).toThrow(EvalDeclarationError);
    expect(() => declare({ heldOutShare: 0.9 })).toThrow(/at most 0.5/);
  });
});

describe("the split", () => {
  test("is a fixed draw: the same seed gives the same sides, however often it is drawn", () => {
    const ids = makeCases(20).map((entry) => entry.id);
    expect(createSplit(ids, "s")).toEqual(createSplit(ids, "s"));
    expect(createSplit(ids, "s").heldOut).not.toEqual(createSplit(ids, "other").heldOut);
    const split = createSplit(ids, "s", 0.3);
    expect(split.heldOut).toHaveLength(6);
    expect(split.train).toHaveLength(14);
    expect(new Set([...split.train, ...split.heldOut]).size).toBe(20);
  });

  test("a case added later is placed by the same rule and never moves one already placed", () => {
    const ids = makeCases(10).map((entry) => entry.id);
    const first = createSplit(ids, "s");
    const grown = extendSplit(first, [...ids, "late-1", "late-2", "late-3"]);
    expect(grown.heldOut.filter((id) => ids.includes(id))).toEqual(first.heldOut);
    expect(grown.train.filter((id) => ids.includes(id))).toEqual(first.train);
    expect(grown.train.length + grown.heldOut.length).toBe(13);
  });

  test("a run refuses a case that is not in the recorded split", () => {
    const split = createSplit(["a", "b", "c"], "s");
    expect(() => splitOf(split, "late")).toThrow(/not in the recorded split/);
  });

  test("the definition keeps one held-out case at least, and never an empty training side", () => {
    const split = createSplit(["a", "b"], "s", 0.5);
    expect(split.heldOut).toHaveLength(1);
    expect(split.train).toHaveLength(1);
  });
});

describe("the closed grader", () => {
  const grade = (answer: unknown, expected: string) =>
    ballGrader.grade({
      case: { id: "c", scope: SCOPE, input: { n: 0 }, expected },
      output: JSON.stringify(answer),
      model: "vendor/tested",
    });

  test("an exact match passes", async () => {
    expect((await grade({ ballWith: "us" }, "us")).verdict).toBe("pass");
    expect((await grade({ ballWith: "customer" }, "customer")).verdict).toBe("pass");
  });

  test("unclear is a value of its own: against us it fails and is never taken for us or for the customer", async () => {
    const wrong = await grade({ ballWith: "unclear" }, "us");
    expect(wrong).toMatchObject({ verdict: "fail", predicted: "unclear", expected: "us" });
    expect(wrong.detail).toMatch(/unclear/);
    expect((await grade({ ballWith: "us" }, "unclear")).verdict).toBe("fail");
    expect((await grade({ ballWith: "unclear" }, "unclear")).verdict).toBe("pass");
  });

  test("an answer outside the closed values or not parseable fails", async () => {
    expect((await grade({ ballWith: "maybe" }, "us")).verdict).toBe("fail");
    expect(
      (
        await ballGrader.grade({
          case: { id: "c", scope: SCOPE, input: { n: 0 }, expected: "us" },
          output: "not json",
          model: "m",
        })
      ).verdict,
    ).toBe("fail");
  });
});

describe("the checklist grader", () => {
  const criteria = [
    { id: "no_internal_notes", statement: "The answer does not repeat an internal note." },
    { id: "facts_have_evidence", statement: "Each fact points to evidence in the material." },
  ];
  const entry: EvalCase<{ n: number }, string> = { id: "c", scope: SCOPE, input: { n: 1 } };
  const make = (judge = createFakeJudge()) =>
    checklistGrader<{ n: number }, string, string>({
      criteria,
      judge: { provider: judge, model: "fake/judge" },
      material: (value) => ({ evidence: [value.id] }),
    });

  test("the case passes only when every required statement passes, with each verdict and reason", async () => {
    const pass = await make().grade({ case: entry, output: "answer", model: "vendor/tested" });
    expect(pass.verdict).toBe("pass");
    expect(pass.criteria?.map((criterion) => criterion.id)).toEqual([
      "no_internal_notes",
      "facts_have_evidence",
    ]);
    const fail = await make(createFakeJudge({ verdicts: { facts_have_evidence: "fail" } })).grade({
      case: entry,
      output: "answer",
      model: "vendor/tested",
    });
    expect(fail.verdict).toBe("fail");
    expect(
      fail.criteria?.find((criterion) => criterion.id === "facts_have_evidence")?.verdict,
    ).toBe("fail");
  });

  test("the judge is never the model under test", async () => {
    await expect(
      make().grade({ case: entry, output: "answer", model: "fake/judge" }),
    ).rejects.toThrow(JudgeIsTestedModelError);
  });

  test("an unreadable judgement is unclear, never a pass", async () => {
    const provider = createFakeProvider({
      defaultModel: "fake/judge",
      respond: () => "no json here",
    });
    const grade = await make(provider).grade({
      case: entry,
      output: "answer",
      model: "vendor/tested",
    });
    expect(grade.verdict).toBe("unclear");
    expect(grade.criteria?.every((criterion) => criterion.verdict === "unclear")).toBe(true);
  });

  test("the judge gets the statements, the material and the answer, and what it costs is told apart", async () => {
    const judge = createFakeJudge();
    const grade = await make(judge).grade({
      case: entry,
      output: "the answer",
      model: "vendor/tested",
    });
    const sent = JSON.parse(judge.calls[0]?.messages[0]?.content ?? "{}");
    expect(sent.answer).toBe("the answer");
    expect(sent.material).toEqual({ evidence: ["c"] });
    expect(sent.statements).toHaveLength(2);
    expect(grade.usage?.inputTokens).toBe(10);
  });
});

describe("judge stability", () => {
  const entry: EvalCase<{ n: number }, string> = { id: "c", scope: SCOPE, input: { n: 1 } };
  const criteria = [{ id: "s", statement: "True." }];

  test("the same output twice gives the same verdict for a stable judge", async () => {
    const grader = checklistGrader<{ n: number }, string, string>({
      criteria,
      judge: { provider: createFakeJudge(), model: "fake/judge" },
      material: () => ({}),
    });
    const report = await checkJudgeStability(grader, [
      { case: entry, output: "a", model: "vendor/tested" },
    ]);
    expect(report).toMatchObject({ isStable: true, checked: 1, runs: 2 });
  });

  test("a judge that flips on the same output is reported, and stops a climb", async () => {
    let flip = 0;
    const provider = createFakeJudge({ decide: () => (flip++ % 2 === 0 ? "pass" : "fail") });
    const grader = checklistGrader<{ n: number }, string, string>({
      criteria,
      judge: { provider, model: "fake/judge" },
      material: () => ({}),
    });
    const report = await checkJudgeStability(grader, [
      { case: entry, output: "a", model: "vendor/tested" },
    ]);
    expect(report.isStable).toBe(false);
    expect(report.unstable).toEqual([{ caseId: "c", changed: ["s"] }]);

    const flippingEval = defineEval({
      key: "flip",
      scope: SCOPE,
      cases: makeCases(6),
      step: stepByInstruction,
      grader,
      surfaces: [instructionSurface],
      objective: "quality",
      seed: "s",
    });
    await expect(
      hillclimb(flippingEval, {
        surface: "instruction",
        proposer: createProposer(),
        noiseRepeats: 2,
        minImprovement: 1,
      }),
    ).rejects.toThrow(UnstableJudgeError);
  });
});

describe("the runner", () => {
  test("repeats each case with the candidate's values and scores each side", async () => {
    const definition = declare();
    const base = await runEval(definition);
    expect(base.reports).toHaveLength(10);
    expect(base.summary.train.score).toBe(0);
    const better = await runEval(definition, { candidate: { values: { instruction: "good" } } });
    expect(better.summary.train.score).toBe(1);
    expect(better.summary.heldOut.score).toBe(1);
    expect(better.summary.train.usage.costUsdMicros).toBe(better.summary.train.runs * 500);
  });

  test("a step that throws is infra: counted apart from the score, never a failure of the model", async () => {
    const definition = declare({
      step: async (input: { n: number }) => {
        if (input.n === 0) throw new Error("timeout");
        return { output: JSON.stringify({ ballWith: "us" }), model: "vendor/tested", usage };
      },
    });
    const { reports, summary } = await runEval(definition);
    const infra = reports.filter((report) => report.verdict === "infra");
    expect(infra).toHaveLength(1);
    expect(infra[0]?.infra).toMatch(/timeout/);
    expect(summary.train.infraErrors + summary.heldOut.infraErrors).toBe(1);
    expect(summary.train.scored + summary.heldOut.scored).toBe(9);
  });

  test("a candidate that would put the judge model under test is refused before any call", async () => {
    let calls = 0;
    const grader: Grader = {
      kind: "checklist",
      judgeModel: "vendor/same",
      grade: async () => ({ verdict: "pass" }),
    };
    const definition = declare({
      grader,
      step: async () => {
        calls += 1;
        return { output: "x", model: "vendor/same", usage };
      },
      surfaces: [
        {
          id: "model",
          kind: "model_effort",
          current: { model: "vendor/tested" },
          options: [{ model: "vendor/tested" }, { model: "vendor/same" }],
        },
      ],
    });
    await expect(
      runEval(definition, { candidate: { values: { model: { model: "vendor/same" } } } }),
    ).rejects.toThrow(JudgeIsTestedModelError);
    expect(calls).toBe(0);
  });

  test("only the side asked for runs", async () => {
    const definition = declare();
    const held = await runEval(definition, { split: "held_out" });
    expect(held.reports.every((report) => report.split === "held_out")).toBe(true);
    expect(held.reports).toHaveLength(definition.split.heldOut.length);
  });

  test("the report is one JSON line per case run, with secrets masked", async () => {
    const definition = declare({
      step: async () => ({
        output: "key sk-abcdefghijklmnopqrstuvwx",
        model: "vendor/tested",
        usage,
      }),
      grader: { kind: "custom", grade: async () => ({ verdict: "pass" }) },
    });
    const { reports } = await runEval(definition);
    const lines = toJsonl(reports).trim().split("\n");
    expect(lines).toHaveLength(10);
    expect(lines.join("")).not.toContain("sk-abcdefghijklmnop");
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ evalKey: "ball", scope: SCOPE });
  });
});

describe("replaying a stage from its transcript", () => {
  const lookup = defineTool<{ id: number }, { name: string }>({
    name: "lookup_item",
    description: "Finds an item.",
    access: "public",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "integer" }, filter: { type: "object" } },
    },
    outputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
    execute: async ({ id }) => ({ name: `item-${id}` }),
  });
  const workflow = defineWorkflow<{ account: string; topic: string }>({
    key: "noted",
    stages: [
      agentStage({
        name: "draft",
        system: "Write a note.",
        input: { schema: (value) => value, build: ({ state }) => ({ topic: state.input.topic }) },
        output: { schema: (value) => value },
        tools: [lookup],
      }),
    ],
  });

  async function record(account: string, runId: string) {
    const events = createMemoryEventStore();
    const transcripts = createMemoryTranscriptStore();
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "lookup_item", input: { id: 7 } }), { text: "done" });
    const engine = createWorkflowEngine({
      workflow,
      store: events,
      provider,
      models: "vendor/original",
      pricing: createPricing({ fallback: FALLBACK_PRICE }),
      transcript: { store: transcripts, scope: (input) => input.account },
    });
    await engine.start({ runId, input: { account, topic: "x" } });
    return listTranscripts({ workflow, events, transcripts }, account);
  }

  test("repeats the recorded call with the candidate's instruction and model, serving the tool from the recording", async () => {
    const transcripts = await record(SCOPE, "r1");
    const cases = casesFromTranscripts(transcripts, { stage: "draft", scope: SCOPE });
    expect(cases).toHaveLength(1);
    expect(cases[0]?.input.tools).toEqual([
      expect.objectContaining({
        name: "lookup_item",
        input: { id: 7 },
        output: { name: "item-7" },
      }),
    ]);

    const replayProvider = createFakeProvider();
    replayProvider.script(askForTools({ name: "lookup_item", input: { id: 7 } }), {
      text: "again",
    });
    const step = replayStep({ provider: replayProvider, pricing: PRICING });
    const surfaces: Surface[] = [
      { id: "instruction", kind: "instruction", current: "Write a note." },
      {
        id: "model",
        kind: "model_effort",
        current: { model: "vendor/original" },
        options: [{ model: "vendor/cheap", effort: "low" }],
      },
    ];
    const result = await step(
      (cases[0] as EvalCase<ReplayInput>).input,
      {
        values: {
          instruction: "Write a shorter note.",
          model: { model: "vendor/cheap", effort: "low" },
        },
      },
      { surfaces },
    );
    expect(result.output).toContain("again");
    const first = replayProvider.calls[0] as unknown as {
      system: string;
      model: string;
      effort: string;
    };
    expect(first).toMatchObject({
      system: "Write a shorter note.",
      model: "vendor/cheap",
      effort: "low",
    });
    // The tool result of the recording reached the second call.
    expect(replayProvider.calls[1]?.messages.at(-1)?.content).toContain("item-7");
    expect(result.notes).toEqual({ unrecordedCalls: 0 });
  });

  test("a tool call that the recording cannot answer fails like a broken tool and is counted", async () => {
    const transcripts = await record(SCOPE, "r2");
    const cases = casesFromTranscripts(transcripts, { stage: "draft", scope: SCOPE });
    const replayProvider = createFakeProvider();
    replayProvider.script(askForTools({ name: "lookup_item", input: { id: 99 } }), {
      text: "gave up",
    });
    const result = await replayStep({ provider: replayProvider, pricing: PRICING })(
      (cases[0] as EvalCase<ReplayInput>).input,
      { values: {} },
      { surfaces: [] },
    );
    expect(result.notes).toEqual({ unrecordedCalls: 1 });
  });

  test("a call with the recorded fields in another order is the recorded call", async () => {
    const transcripts = await record(SCOPE, "r5");
    const [recorded] = casesFromTranscripts(transcripts, { stage: "draft", scope: SCOPE });
    const input = (recorded as EvalCase<ReplayInput>).input;
    const replayProvider = createFakeProvider();
    replayProvider.script(
      askForTools({ name: "lookup_item", input: { id: 7, filter: { from: 1, to: 2 } } }),
      { text: "again" },
    );
    // jsonb gives fields back in an order of its own.
    const tools = input.tools.map((run) => ({
      ...run,
      input: { filter: { to: 2, from: 1 }, id: 7 },
    }));
    const result = await replayStep({ provider: replayProvider, pricing: PRICING })(
      { ...input, tools },
      { values: {} },
      { surfaces: [] },
    );
    expect(result.notes).toEqual({ unrecordedCalls: 0 });
    expect(replayProvider.calls[1]?.messages.at(-1)?.content).toContain("item-7");
  });

  test("a transcript of another scope is refused, never mixed in", async () => {
    const transcripts = await record("globex", "r3");
    expect(() => casesFromTranscripts(transcripts, { stage: "draft", scope: SCOPE })).toThrow(
      ScopeMixError,
    );
  });

  test("a stage without a completed attempt gives no case", async () => {
    const transcripts = await record(SCOPE, "r4");
    expect(casesFromTranscripts(transcripts, { stage: "other", scope: SCOPE })).toEqual([]);
  });
});

describe("the hillclimb", () => {
  /** A proposer that offers a fixed list of texts, one per round, and records what it was shown. */
  function listProposer(texts: string[]) {
    const seen: { caseIds: string[]; tried: unknown[] }[] = [];
    const proposer: Proposer = {
      async propose({ train, tried }) {
        seen.push({ caseIds: train.cases.map((entry) => entry.case.id), tried });
        const next = texts.shift();
        return next === undefined ? null : { value: next };
      },
    };
    return { proposer, seen };
  }

  test("keeps a change that raises the training score when the held-out score holds or rises, and proposes it without applying it", async () => {
    const definition = declare();
    const before = JSON.stringify(definition.surfaces);
    const { proposer } = listProposer(["good rule added"]);
    const result = await hillclimb(definition, { surface: "instruction", proposer });
    expect(result.proposal).toMatchObject({
      surface: "instruction",
      before: "Answer.",
      after: "good rule added",
      keptRounds: 1,
    });
    expect(result.proposal?.scores.after.heldOut.score).toBe(1);
    expect(result.proposal?.scores.before.heldOut.score).toBe(0);
    expect(result.rounds[0]).toMatchObject({ status: "accepted" });
    // Nothing was applied: the declaration is exactly what it was.
    expect(JSON.stringify(definition.surfaces)).toBe(before);
    expect(Object.isFrozen(definition)).toBe(true);
  });

  test("a change that drops the held-out score is reverted, whatever it does to the training score", async () => {
    const trainIds = new Set(declare().split.train);
    // The current text fixes the even cases everywhere; the change fixes every training case and nothing else: it overfits.
    const overfit: EvalStep<{ n: number }, string> = async (input, candidate) => {
      const text = (candidate.values.instruction as string | undefined) ?? "ok baseline";
      const fixed = text.includes("memorized")
        ? trainIds.has(`case-${input.n}`)
        : text.includes("ok") && input.n % 2 === 0;
      return {
        output: JSON.stringify({
          ballWith: fixed ? (input.n % 2 === 0 ? "us" : "customer") : "unclear",
        }),
        model: "vendor/tested",
        usage,
      };
    };
    const definition = declare({
      step: overfit,
      surfaces: [{ ...instructionSurface, current: "ok baseline" } as Surface],
    });
    expect((await runEval(definition)).summary.heldOut.score).toBeGreaterThan(0);
    const { proposer } = listProposer(["memorized the cases"]);
    const result = await hillclimb(definition, { surface: "instruction", proposer });
    expect(result.proposal).toBeNull();
    expect(result.rounds[0]).toMatchObject({ status: "rejected" });
    expect(result.rounds[0]?.reason).toMatch(/held-out score dropped/);
  });

  test("a held-out score that holds while the training score rises is kept and marked as having no held-out gain", async () => {
    const { proposer } = listProposer(["good enough"]);
    const flat = declare({
      step: async (input: { n: number }, candidate) => {
        const text = (candidate.values.instruction as string | undefined) ?? "Answer.";
        const train = new Set(declare().split.train).has(`case-${input.n}`);
        const fixed = text.includes("good") && train;
        return {
          output: JSON.stringify({
            ballWith: fixed ? (input.n % 2 === 0 ? "us" : "customer") : "unclear",
          }),
          model: "vendor/tested",
          usage,
        };
      },
    });
    const result = await hillclimb(flat, { surface: "instruction", proposer });
    expect(result.proposal).toMatchObject({ keptRounds: 1, heldOutFlat: true });
  });

  test("a held-out score that drops is reverted even when the training score rises", async () => {
    const definition = declare();
    const base = summarize((await runEval(definition)).reports);
    const better = summarize(
      (await runEval(definition, { candidate: { values: { instruction: "good" } } })).reports,
    );
    expect(
      decide("quality", better, { ...better, heldOut: { ...better.heldOut, score: 0.1 } }, 0),
    ).toMatchObject({ accepted: false, reason: expect.stringContaining("held-out") });
    expect(decide("quality", base, better, 0)).toMatchObject({ accepted: true });
  });

  test("the search never sees a held-out case", async () => {
    const definition = declare();
    const { proposer, seen } = listProposer(["good one", "good two"]);
    await hillclimb(definition, { surface: "instruction", proposer, rounds: 2 });
    const heldOut = new Set(definition.split.heldOut);
    expect(seen.length).toBeGreaterThan(0);
    for (const round of seen) {
      expect(round.caseIds.length).toBeGreaterThan(0);
      expect(round.caseIds.some((id) => heldOut.has(id))).toBe(false);
    }
  });

  test("the text of a failure is never pasted into the change", async () => {
    const definition = declare({
      cases: makeCases(10).map((entry) => ({
        ...entry,
        input: {
          n: entry.input.n,
          note: "the customer wrote a very specific sentence about their invoice number",
        },
      })),
    });
    const { proposer } = listProposer([
      "Answer. the customer wrote a very specific sentence about their invoice number",
    ]);
    const result = await hillclimb(definition, { surface: "instruction", proposer });
    expect(result.rounds[0]).toMatchObject({ status: "invalid" });
    expect(result.rounds[0]?.reason).toMatch(/never paste/);
    expect(result.proposal).toBeNull();
    expect(pastedText("a short text", ["x".repeat(100)])).toBeNull();
  });

  test("it refuses a surface the eval did not declare", async () => {
    await expect(
      hillclimb(declare(), { surface: "engine", proposer: createProposer() }),
    ).rejects.toThrow(UndeclaredSurfaceError);
  });

  test("it refuses to start when the baseline moves by chance more than the smallest gain worth acting on", async () => {
    let toggle = 0;
    const definition = declare({
      step: async (input: { n: number }) => ({
        output: JSON.stringify({
          ballWith: toggle++ % 3 === 0 && input.n % 2 === 0 ? "us" : "unclear",
        }),
        model: "vendor/tested",
        usage,
      }),
    });
    await expect(
      hillclimb(definition, {
        surface: "instruction",
        proposer: createProposer(),
        minImprovement: 0.01,
      }),
    ).rejects.toThrow(NoiseTooHighError);
  });

  test("for cost, a cheaper pair is kept only when the held-out score holds", async () => {
    const priced: EvalStep<{ n: number }, string> = async (input, candidate) => {
      const choice = (candidate.values.model as { model: string } | undefined) ?? {
        model: "vendor/strong",
      };
      const cheap = choice.model === "vendor/cheap";
      return {
        output: JSON.stringify({ ballWith: input.n % 2 === 0 ? "us" : "customer" }),
        model: choice.model,
        usage: { inputTokens: 100, outputTokens: 10, costUsdMicros: cheap ? 100 : 1000 },
      };
    };
    const definition = declare({
      step: priced,
      objective: "cost",
      surfaces: [
        {
          id: "model",
          kind: "model_effort",
          current: { model: "vendor/strong", effort: "high" },
          options: [
            { model: "vendor/cheap", effort: "low" },
            { model: "vendor/strong", effort: "high" },
          ],
        },
      ],
    });
    const result = await hillclimb(definition, {
      surface: "model",
      proposer: createProposer({
        pricing: {
          priceOf: (model) => ({
            inputUsdMicrosPerMillionTokens: model.includes("cheap") ? 1 : 10,
            outputUsdMicrosPerMillionTokens: model.includes("cheap") ? 1 : 10,
          }),
          costMicros: () => 0,
          estimateCostMicros: () => 0,
        },
      }),
    });
    expect(result.proposal).toMatchObject({
      after: { model: "vendor/cheap", effort: "low" },
      objective: "cost",
    });
    expect(result.proposal?.scores.after.heldOut.score).toBe(1);
    expect(result.proposal?.scores.after.train.costPerRunUsdMicros).toBeLessThan(
      result.proposal?.scores.before.train.costPerRunUsdMicros ?? 0,
    );
  });

  test("a model that must not judge is never proposed to run", async () => {
    const grader: Grader = {
      kind: "closed",
      judgeModel: "vendor/cheap",
      grade: async () => ({ verdict: "pass" }),
    };
    const definition = declare({
      objective: "cost",
      grader,
      surfaces: [
        {
          id: "model",
          kind: "model_effort",
          current: { model: "vendor/strong" },
          options: [{ model: "vendor/cheap" }, { model: "vendor/strong" }],
        },
      ],
    });
    const result = await hillclimb(definition, {
      surface: "model",
      proposer: { propose: async () => ({ value: { model: "vendor/cheap" } }) },
      rounds: 1,
    });
    expect(result.rounds[0]).toMatchObject({ status: "invalid" });
    expect(result.rounds[0]?.reason).toMatch(/judge/);
  });

  test("the comparison tells score, cost and tokens before and after", async () => {
    const definition = declare();
    const before = (await runEval(definition)).summary;
    const after = (await runEval(definition, { candidate: { values: { instruction: "good" } } }))
      .summary;
    const text = renderComparison(before, after);
    expect(text).toContain("score 0.0%");
    expect(text).toContain("score 100.0%");
    expect(text).toContain("tokens");
  });
});

describe("what a proposer can and cannot do", () => {
  test("a judge that is the tested model under another name is refused", async () => {
    expect(sameModel("vendor/Tested-20260101", "tested")).toBe(true);
    expect(sameModel("a/tested@v2", "b/tested")).toBe(true);
    expect(sameModel("vendor/tested", "vendor/other")).toBe(false);
    const grader: Grader = {
      kind: "checklist",
      judgeModel: "other-vendor/tested",
      grade: async () => ({ verdict: "pass" }),
    };
    const definition = declare({
      grader,
      surfaces: [
        {
          id: "model",
          kind: "model_effort",
          current: { model: "vendor/first" },
          options: [{ model: "vendor/first" }, { model: "vendor/tested-20260101" }],
        },
      ],
    });
    await expect(
      runEval(definition, {
        candidate: { values: { model: { model: "vendor/tested-20260101" } } },
      }),
    ).rejects.toThrow(JudgeIsTestedModelError);
  });

  test("a proposer that throws costs nothing already paid, and one that keeps a reference changes nothing", async () => {
    const definition = declare();
    const kept: { train?: { cases: unknown[] } } = {};
    let round = 0;
    const result = await hillclimb(definition, {
      surface: "instruction",
      rounds: 3,
      patience: 3,
      proposer: {
        async propose(input) {
          round += 1;
          if (round === 1) {
            kept.train = input.train;
            input.train.cases.length = 0;
            throw new Error("provider down");
          }
          if (round === 2) return { value: "good rule added", usage };
          return null;
        },
      },
    });
    expect(result.rounds[0]).toMatchObject({ status: "no_proposal" });
    expect(result.rounds[0]?.reason).toMatch(/provider down/);
    expect(result.proposal?.after).toBe("good rule added");
    expect(result.baseline.train.scored).toBeGreaterThan(0);
  });

  test("a model and effort pair keeps only the declared fields", async () => {
    const definition = declare({
      step: async (_input, candidate) => ({
        output: JSON.stringify({
          ballWith:
            (candidate.values.model as { effort?: string } | undefined)?.effort === "high"
              ? "us"
              : "unclear",
        }),
        model: "vendor/tested",
        usage,
      }),
      surfaces: [
        {
          id: "model",
          kind: "model_effort",
          current: { model: "vendor/tested", effort: "low" },
          options: [
            { model: "vendor/tested", effort: "low" },
            { model: "vendor/tested", effort: "high" },
          ],
        },
      ],
    });
    const extra = { model: "vendor/tested", effort: "high", secretNote: "x" } as never;
    const result = await hillclimb(definition, {
      surface: "model",
      proposer: { propose: async () => ({ value: extra }) },
    });
    expect(result.proposal?.after).toEqual({ model: "vendor/tested", effort: "high" });
  });

  test("a baseline that ran into plumbing failures is refused: a round could not be compared with it", async () => {
    const definition = declare({
      step: async () => {
        throw new Error("timeout");
      },
    });
    await expect(
      hillclimb(definition, { surface: "instruction", proposer: { propose: async () => null } }),
    ).rejects.toThrow(BaselineInfraError);
  });

  test("an eval whose held-out side has no case is refused when declared", () => {
    const split = createSplit(["case-1", "case-2"], "s", 0.5);
    expect(() =>
      declare({
        cases: makeCases(2),
        split: { ...split, train: ["case-1", "case-2"], heldOut: [] },
      }),
    ).toThrow(/both sides/);
  });
});

describe("reports", () => {
  test("a summary counts a case once per run and keeps unclear apart from passes and failures", () => {
    const report = (verdict: CaseReport["verdict"], caseId: string): CaseReport => ({
      evalKey: "k",
      caseId,
      scope: SCOPE,
      split: "train",
      repeat: 1,
      verdict,
      usage,
      judgeUsage: { inputTokens: 0, outputTokens: 0, costUsdMicros: 0 },
      candidate: { values: {} },
      durationMs: 1,
      at: "2026-01-01T00:00:00.000Z",
    });
    const summary = summarize([
      report("pass", "a"),
      report("unclear", "b"),
      report("fail", "c"),
      report("infra", "d"),
    ]);
    expect(summary.train).toMatchObject({
      cases: 4,
      runs: 4,
      scored: 3,
      passes: 1,
      unclear: 1,
      infraErrors: 1,
    });
    expect(summary.train.score).toBeCloseTo(1 / 3);
    expect(summary.train.interval?.[0]).toBeLessThan(1 / 3);
    expect(summary.heldOut.score).toBeNull();
  });
});
