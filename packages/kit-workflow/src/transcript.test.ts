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
  createRedactor,
  createWorkflowEngine,
  defineWorkflow,
  gateStage,
  labelTranscript,
  listTranscripts,
  readTranscript,
  REDACTED,
  TranscriptScopeError,
  type TranscriptConfig,
} from "./index.ts";
import { runTranscriptStoreConformance } from "./testing.ts";

runTranscriptStoreConformance("memory", async () => ({ store: createMemoryTranscriptStore() }));

const SECRET = "SECRET-MARKER-9c1d-ab12";

interface Input {
  account: string;
  topic: string;
}

const lookup = defineTool<{ id: number; apiKey?: string }, { name: string; note: string }>({
  name: "lookup_item",
  description: "Finds an item.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: { id: { type: "integer" }, apiKey: { type: "string" } },
  },
  outputSchema: {
    type: "object",
    required: ["name"],
    properties: { name: { type: "string" }, note: { type: "string" } },
  },
  execute: async ({ id }) => ({ name: `item-${id}`, note: `read with ${SECRET}` }),
});

const workflow = defineWorkflow<Input>({
  key: "transcribed",
  stages: [
    agentStage({
      name: "draft",
      system: "Write a note.",
      input: {
        schema: (value) => value,
        build: ({ state }) => ({ topic: state.input.topic }),
      },
      output: { schema: (value) => value, jsonSchema: { type: "object" } },
      tools: [lookup],
    }),
    gateStage({ name: "review", reviews: "draft", decisions: { approve: { to: "continue" } } }),
  ],
});

function setup(overrides: Partial<TranscriptConfig<Input>> = {}) {
  const events = createMemoryEventStore();
  const transcripts = createMemoryTranscriptStore();
  const provider = createFakeProvider();
  const errors: unknown[] = [];
  const engine = createWorkflowEngine<Input>({
    workflow,
    store: events,
    provider,
    models: "vendor/model",
    pricing: createPricing({ fallback: FALLBACK_PRICE }),
    transcript: {
      store: transcripts,
      scope: (input) => input.account,
      context: (input) => ({ rules: "v7", account: input.account }),
      onError: (error) => errors.push(error),
      ...overrides,
    },
  });
  return { engine, events, transcripts, provider, errors };
}

describe("the transcript of a run", () => {
  test("keeps the input, the locked context, each model call and tool run, the output and how the run ended", async () => {
    const { engine, events, transcripts, provider } = setup();
    provider.script(askForTools({ name: "lookup_item", input: { id: 7 } }), { text: "done" });
    await engine.start({ runId: "r1", input: { account: "acme", topic: "x" } });
    await engine.decide("r1", "review", { decision: "approve", decidedBy: "ana" });

    const transcript = await readTranscript({ workflow, events, transcripts }, "acme", "r1");
    expect(transcript).not.toBeNull();
    if (!transcript) return;
    expect(transcript.input).toEqual({ account: "acme", topic: "x" });
    expect(transcript.context).toEqual({ rules: "v7", account: "acme" });
    expect(transcript.scope).toBe("acme");
    const [draft] = transcript.stages;
    expect(draft?.stage).toBe("draft");
    const [attempt] = draft?.attempts ?? [];
    expect(attempt?.end).toEqual({ type: "completed", output: { text: "done" } });
    const [first, second] = attempt?.exchanges ?? [];
    expect(first?.request.system).toBe("Write a note.");
    expect(first?.request.messages[0]?.content).toBe(JSON.stringify({ topic: "x" }));
    expect(first?.tools).toEqual([
      expect.objectContaining({ name: "lookup_item", input: { id: 7 }, outcome: "ok" }),
    ]);
    // The second call was asked with what the tool returned.
    expect(second?.request.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
    ]);
    expect(second?.completion?.content).toContain("done");
    expect(transcript.outputs.draft).toEqual({ text: "done" });
    expect(transcript.outcome).toMatchObject({
      status: "done",
      decisions: [{ gate: "review", decision: { decision: "approve", decidedBy: "ana" } }],
    });
    expect(transcript.cost.calls).toBe(2);
  });

  test("a run stopped at a gate says so, and a later fact is a new record, never an edit", async () => {
    const { engine, events, transcripts } = setup();
    await engine.start({ runId: "r2", input: { account: "acme", topic: "y" } });
    const deps = { workflow, events, transcripts };
    expect((await readTranscript(deps, "acme", "r2"))?.outcome).toMatchObject({
      status: "waiting_gate",
      pendingGate: "review",
    });
    await labelTranscript({ store: transcripts }, "acme", "r2", {
      name: "sent",
      value: true,
      by: "ana",
    });
    const after = await readTranscript(deps, "acme", "r2");
    expect(after?.labels).toEqual([
      expect.objectContaining({ name: "sent", value: true, by: "ana" }),
    ]);
    expect(after?.stages[0]?.attempts).toHaveLength(1);
  });

  test("the result is immutable", async () => {
    const { engine, events, transcripts } = setup();
    await engine.start({ runId: "r3", input: { account: "acme", topic: "z" } });
    const transcript = await readTranscript({ workflow, events, transcripts }, "acme", "r3");
    expect(Object.isFrozen(transcript)).toBe(true);
    expect(Object.isFrozen(transcript?.stages[0]?.attempts[0]?.exchanges[0]?.request)).toBe(true);
    expect(() => {
      (transcript as { runId: string }).runId = "other";
    }).toThrow();
  });

  test("a rework keeps each pass apart even when the attempt number comes back", async () => {
    const events = createMemoryEventStore();
    const transcripts = createMemoryTranscriptStore();
    const reviewed = defineWorkflow<Input>({
      key: "reworked",
      stages: [
        agentStage({
          name: "draft",
          system: "Write.",
          input: { schema: (value) => value, build: () => ({}) },
          output: { schema: (value) => value },
        }),
        gateStage({
          name: "review",
          reviews: "draft",
          decisions: {
            approve: { to: "continue" },
            request_changes: { goto: "draft", feedback: "instruction" },
          },
        }),
      ],
    });
    const provider = createFakeProvider();
    provider.script({ text: "first" }, { text: "second" });
    const engine = createWorkflowEngine<Input>({
      workflow: reviewed,
      store: events,
      provider,
      models: "vendor/model",
      pricing: createPricing({ fallback: FALLBACK_PRICE }),
      transcript: { store: transcripts, scope: (input) => input.account },
    });
    await engine.start({ runId: "r4", input: { account: "acme", topic: "x" } });
    await engine.decide("r4", "review", {
      decision: "request_changes",
      decidedBy: "ana",
      instruction: "shorter",
    });
    const transcript = await readTranscript(
      { workflow: reviewed, events, transcripts },
      "acme",
      "r4",
    );
    const attempts = transcript?.stages[0]?.attempts ?? [];
    expect(attempts.map((attempt) => attempt.attempt)).toEqual([1, 1]);
    expect(attempts.map((attempt) => attempt.exchanges[0]?.completion?.content)).toEqual([
      JSON.stringify({ text: "first" }),
      JSON.stringify({ text: "second" }),
    ]);
  });
});

describe("what the provider adds outside the loop", () => {
  test("requestExtras are part of the recorded request, so a replay can send the same", async () => {
    const { engine, events, transcripts } = setup({
      requestExtras: (state, stage) => ({ effort: "low", stage, run: state.runId }),
    });
    await engine.start({ runId: "r8", input: { account: "acme", topic: "x" } });
    const transcript = await readTranscript({ workflow, events, transcripts }, "acme", "r8");
    const request = transcript?.stages[0]?.attempts[0]?.exchanges[0]?.request;
    expect(request).toMatchObject({
      effort: "low",
      stage: "draft",
      run: "r8",
      system: "Write a note.",
    });
  });
});

describe("isolation by scope", () => {
  test("a run is read only through its own scope, and the scope never changes", async () => {
    const { engine, events, transcripts } = setup();
    await engine.start({ runId: "r5", input: { account: "acme", topic: "x" } });
    const deps = { workflow, events, transcripts };
    expect(await readTranscript(deps, "globex", "r5")).toBeNull();
    expect((await listTranscripts(deps, "globex")).length).toBe(0);
    expect((await listTranscripts(deps, "acme")).map((entry) => entry.runId)).toEqual(["r5"]);
    await expect(
      transcripts.append("globex", "r5", [{ type: "label", name: "x", value: 1 }]),
    ).rejects.toThrow(TranscriptScopeError);
  });

  test("a run another scope claimed first in the store is never read as this one's", async () => {
    const { engine, events, transcripts } = setup();
    await transcripts.append("globex", "r5b", [{ type: "context", context: null }]);
    await engine.start({ runId: "r5b", input: { account: "acme", topic: "x" } });
    const deps = { workflow, events, transcripts, scopeOf: (input: Input) => input.account };
    expect(await readTranscript(deps, "globex", "r5b")).toBeNull();
  });

  test("a context that throws never fails the run", async () => {
    const { engine, errors } = setup({
      context: () => {
        throw new Error("no context");
      },
    });
    const state = await engine.start({ runId: "r5c", input: { account: "acme", topic: "x" } });
    expect(state.status).toBe("waiting_gate");
    expect(errors.length).toBeGreaterThan(0);
  });

  test("a write that cannot be made never fails the run, and is reported", async () => {
    const { engine, errors } = setup({
      store: {
        append: async () => {
          throw new Error("database down");
        },
        load: async () => [],
        listRunIds: async () => [],
      },
    });
    const state = await engine.start({ runId: "r6", input: { account: "acme", topic: "x" } });
    expect(state.status).toBe("waiting_gate");
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe("secrets never enter", () => {
  test("not in the context, the model content, the tool input or its result", async () => {
    const { engine, events, transcripts, provider } = setup({
      context: () => ({ apiKey: SECRET, rules: "v7" }),
      redact: createRedactor({ values: [SECRET] }),
    });
    provider.script(askForTools({ name: "lookup_item", input: { id: 1, apiKey: SECRET } }), {
      text: `the key is ${SECRET}`,
    });
    await engine.start({ runId: "r7", input: { account: "acme", topic: `use ${SECRET}` } });
    const stored = JSON.stringify(await transcripts.load("acme", "r7"));
    expect(stored).not.toContain(SECRET);
    expect(stored).toContain(REDACTED);
    const transcript = await readTranscript({ workflow, events, transcripts }, "acme", "r7");
    const [first] = transcript?.stages[0]?.attempts[0]?.exchanges ?? [];
    expect(first?.tools[0]?.input).toEqual({ id: 1, apiKey: REDACTED });
  });

  test("the defaults mask keys by name and credentials by shape, without being told the value", () => {
    const redact = createRedactor();
    expect(
      redact({
        password: "p4ss",
        nested: {
          Authorization: "Bearer abcdefghijklmnop",
          note: "see sk-abcdefghijklmnopqrstuv now",
        },
        list: [{ token: "t" }, "ghp_abcdefghijklmnopqrstuvwxyz"],
        keep: 42,
        empty: null,
      }),
    ).toEqual({
      password: REDACTED,
      nested: { Authorization: REDACTED, note: `see ${REDACTED} now` },
      list: [{ token: REDACTED }, REDACTED],
      keep: 42,
      empty: null,
    });
  });

  test("a count of tokens is not a token, and the names of a schema are not secrets", () => {
    const redact = createRedactor();
    expect(
      redact({
        maxOutputTokens: 500,
        usage: { inputTokens: 10 },
        schema: { properties: { token: { type: "string" }, password: { type: "string" } } },
        label: { token: "real" },
      }),
    ).toEqual({
      maxOutputTokens: 500,
      usage: { inputTokens: 10 },
      schema: { properties: { token: { type: "string" }, password: { type: "string" } } },
      label: { token: REDACTED },
    });
  });

  test("a credential inside text (a tool result is text to the model) is masked", () => {
    const redact = createRedactor();
    const masked = JSON.stringify(
      redact({
        content: '{"user":"ana","password":"hunter2","access_token": "opaque-value"}',
        url: "see https://ana:hunter2@example.com/path",
      }),
    );
    expect(masked).not.toContain("hunter2");
    expect(masked).not.toContain("opaque-value");
    expect(masked).toContain("ana");
  });

  test("a value that loops back on itself, or fans out, costs its size and ends", () => {
    const redact = createRedactor();
    const node: Record<string, unknown> = { name: "n" };
    node.a = node;
    node.b = node;
    node.c = node;
    expect(JSON.stringify(redact(node))).toContain("[circular]");
    let diamond: Record<string, unknown> = { leaf: "x" };
    for (let level = 0; level < 30; level++) diamond = { left: diamond, right: diamond };
    const started = performance.now();
    redact(diamond);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("text a database cannot store is made storable", () => {
    expect(createRedactor()("a\u0000b\ud800c")).toBe("ab\ufffdc");
  });

  test("it never changes what it was given", () => {
    const given = { token: "t", nested: { secret: "s" } };
    createRedactor()(given);
    expect(given).toEqual({ token: "t", nested: { secret: "s" } });
  });
});
