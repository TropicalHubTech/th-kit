// In-process micro benchmarks of the AI hot paths. Prints one JSON object. Uses bare stubs (no structuredClone of the fake).
import {
  defineAssistant,
  type CostLedger,
  answer,
  provisionAssistants,
  runToolLoop,
  type AiProvider,
  type CompletionRequest,
} from "../../packages/kit-ai/src/index.ts";
import { checkSchema, defineTool, isValid, runTool } from "../../packages/kit-tools/src/index.ts";
import { estimateTokens, FALLBACK_PRICE } from "../../packages/kit-ai/src/pricing.ts";

const time = (iterations: number, run: () => void): number => {
  for (let index = 0; index < Math.min(iterations, 20_000); index++) run(); // warm up the JIT
  const started = performance.now();
  for (let index = 0; index < iterations; index++) run();
  return ((performance.now() - started) * 1000) / iterations; // microseconds per call
};
const timeAsync = async (iterations: number, run: () => Promise<unknown>): Promise<number> => {
  for (let index = 0; index < Math.min(iterations, 5_000); index++) await run();
  const started = performance.now();
  for (let index = 0; index < iterations; index++) await run();
  return ((performance.now() - started) * 1000) / iterations;
};
const round = (value: number): number => Math.round(value * 1000) / 1000;

const tool = defineTool<{ id: number; tags: string[] }, { name: string; ok: boolean }>({
  name: "bench_tool",
  description: "d",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["id", "tags"],
    properties: {
      id: { type: "integer", minimum: 1 },
      tags: { type: "array", items: { type: "string", maxLength: 20 }, maxItems: 8 },
    },
  },
  outputSchema: {
    type: "object",
    required: ["name", "ok"],
    properties: { name: { type: "string" }, ok: { type: "boolean" } },
  },
  execute: async ({ id }) => ({ name: `item-${id}`, ok: true }),
});
const input = { id: 7, tags: ["a", "b", "c", "d"] };

// Schema check: the explaining checker (collects problems into arrays) against the allocation-free one the hot path uses.
const checkMicros = time(200_000, () => void (checkSchema(tool.inputSchema, input).length === 0));
const validMicros = time(200_000, () => void isValid(tool.inputSchema, input));

// Cost estimate: building a string of N characters just to count it (the straight port) against plain arithmetic.
const oldEstimate = (chars: number, maxOut: number): number => {
  const tokens = Math.ceil("x".repeat(chars).length / 3);
  return Math.ceil(
    (tokens * FALLBACK_PRICE.inputUsdMicrosPerMillionTokens +
      maxOut * FALLBACK_PRICE.outputUsdMicrosPerMillionTokens) /
      1_000_000,
  );
};
const newEstimate = (chars: number, maxOut: number): number =>
  Math.ceil(
    (estimateTokens(chars) * FALLBACK_PRICE.inputUsdMicrosPerMillionTokens +
      maxOut * FALLBACK_PRICE.outputUsdMicrosPerMillionTokens) /
      1_000_000,
  );
const estimateOldMicros = time(100_000, () => void oldEstimate(8_000, 400));
const estimateNewMicros = time(1_000_000, () => void newEstimate(8_000, 400));

// Tool-loop overhead: a stub provider answers instantly, so what is measured is the base: budget check, tool validation and run,
// result framing, cost accounting.
let calls = 0;
const stub: AiProvider = {
  defaultModel: "vendor/priced",
  async complete(request: CompletionRequest) {
    calls += 1;
    const asks = request.messages.length === 1;
    return asks
      ? {
          content: "",
          model: request.model,
          inputTokens: 100,
          outputTokens: 10,
          toolCalls: [{ id: "c", name: "bench_tool", input }],
        }
      : { content: '{"reply":"ok"}', model: request.model, inputTokens: 120, outputTokens: 10 };
  },
};
const request: CompletionRequest = {
  model: "vendor/priced",
  system: "rules ".repeat(200),
  messages: [{ role: "user", content: "question" }],
  schemaName: "r",
  schema: { type: "object" },
  maxOutputTokens: 200,
  temperature: 0,
};
const plainStub: AiProvider = {
  defaultModel: "vendor/priced",
  async complete(req) {
    return { content: '{"reply":"ok"}', model: req.model, inputTokens: 100, outputTokens: 10 };
  },
};
const providerOnlyMicros = await timeAsync(100_000, () => plainStub.complete(request));
const oneStepLoopMicros = await timeAsync(100_000, () =>
  runToolLoop({
    provider: plainStub,
    request,
    tools: [tool],
    toolContext: { principal: null },
    maxSteps: 3,
    budgetMicros: 1e9,
  }),
);
const toolStepLoopMicros = await timeAsync(30_000, () =>
  runToolLoop({
    provider: stub,
    request,
    tools: [tool],
    toolContext: { principal: null },
    maxSteps: 3,
    budgetMicros: 1e9,
  }),
);
const runToolMicros = await timeAsync(300_000, () => runTool(tool, input, { principal: null }));

// A whole answer: screen, switch, reserve, loop, settle, leak check, validate (memory ledger).
const assistant = defineAssistant<{ reply: string }>({
  key: "bench",
  schemaName: "r",
  instructions:
    "You are a benchmark helper that answers briefly and only about benchmarks, never anything else at all.",
  audience: "public",
  tools: [{ tool }],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string" } },
    },
    validate: (raw) => ({ ok: true, value: JSON.parse(raw) as { reply: string } }),
  },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0, historyLimit: 4 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 1e15,
    scopeCeilingUsdMicros: 1e15,
    subjectHourlyLimit: 1e9,
    subjectDailyLimit: 1e9,
  },
});
// A constant-time ledger: the base's own overhead is what is measured. A real ledger adds its database round trips (see the docs).
const ledger: CostLedger = {
  ensure: async () => {},
  getSwitch: async () => ({ key: "bench", model: null, lockVersion: 0, ...assistant.defaults }),
  update: async () => ({ ok: true, lockVersion: 1 }),
  reserve: async () => ({ ok: true, usageId: "1" }),
  settle: async () => {},
  monthSpentMicros: async () => 0,
  callsToday: async () => 0,
  detach: async () => 0,
};
await provisionAssistants(ledger, [assistant]);
let reference = 0;
const answerMicros = await timeAsync(20_000, () =>
  answer(
    assistant,
    { provider: stub, ledger },
    { reference: `r${reference++}`, question: "How fast is it?", context: { principal: null } },
  ),
);

console.log(
  JSON.stringify({
    schemaCheck: { explainingMicros: round(checkMicros), isValidMicros: round(validMicros) },
    costEstimate: {
      straightPortMicros: round(estimateOldMicros),
      arithmeticMicros: round(estimateNewMicros),
    },
    loop: {
      providerOnlyMicros: round(providerOnlyMicros),
      plainAnswerMicros: round(oneStepLoopMicros),
      plainAnswerOverheadMicros: round(oneStepLoopMicros - providerOnlyMicros),
      toolStepAnswerMicros: round(toolStepLoopMicros),
      overheadPerStepMicros: round((toolStepLoopMicros - 2 * providerOnlyMicros) / 2),
      runToolMicros: round(runToolMicros),
      fullAnswerMicros: round(answerMicros),
      callsMade: calls,
    },
  }),
);
