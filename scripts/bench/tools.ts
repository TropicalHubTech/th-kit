// In-process micro benchmarks of kit-tools: what the kit adds around a tool call. Prints one JSON object (median of runs is
// taken by `bun run bench`). The tool body is a constant-time function, so only validation, registry and framing are measured.
import {
  checkSchema,
  createToolRegistry,
  defineTool,
  isValid,
  runTool,
} from "../../packages/kit-tools/src/index.ts";
import { round } from "./lib.ts";

const time = (iterations: number, run: () => void): number => {
  for (let index = 0; index < Math.min(iterations, 20_000); index++) run();
  const started = performance.now();
  for (let index = 0; index < iterations; index++) run();
  return ((performance.now() - started) * 1000) / iterations;
};
const timeAsync = async (iterations: number, run: () => Promise<unknown>): Promise<number> => {
  for (let index = 0; index < Math.min(iterations, 5_000); index++) await run();
  const started = performance.now();
  for (let index = 0; index < iterations; index++) await run();
  return ((performance.now() - started) * 1000) / iterations;
};

const tool = defineTool<{ id: number; tags: string[] }, { name: string; ok: boolean }>({
  name: "bench_tool",
  description: "A tool with a typical input and output schema.",
  access: "authenticated",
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
const good = { id: 7, tags: ["a", "b", "c", "d"] };
const bad = { id: "7", tags: ["a", 2] };
const context = { principal: "user-1" };

// The registry of a real server: 50 tools, looked up by name on every call.
const many = Array.from({ length: 50 }, (_, index) =>
  defineTool<{ id: number }, { ok: boolean }>({
    name: `tool_${index}`,
    description: "d",
    access: "public",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: { id: { type: "integer" } },
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" } } },
    execute: async () => ({ ok: true }),
  }),
);
const registry = createToolRegistry([tool, ...many]);

const validOnlyMicros = time(500_000, () => void isValid(tool.inputSchema, good));
const rejectMicros = time(500_000, () => void isValid(tool.inputSchema, bad));
const explainMicros = time(200_000, () => void checkSchema(tool.inputSchema, bad));
const executeOnlyMicros = await timeAsync(500_000, () => tool.execute(good, context));
const runToolMicros = await timeAsync(500_000, () => runTool(tool, good, context));
const runToolRejectedMicros = await timeAsync(500_000, () => runTool(tool, bad, context));
const forbiddenMicros = await timeAsync(500_000, () => runTool(tool, good, { principal: null }));
const lookupMicros = time(1_000_000, () => void registry.get("tool_37"));
const specsMicros = time(20_000, () => void registry.specs());
const lookupAndRunMicros = await timeAsync(500_000, async () => {
  const found = registry.get("bench_tool");
  if (found) await runTool(found, good, context);
});

console.log(
  JSON.stringify({
    validateInputMicros: round(validOnlyMicros, 3),
    rejectInputMicros: round(rejectMicros, 3),
    explainRejectionMicros: round(explainMicros, 3),
    executeOnlyMicros: round(executeOnlyMicros, 3),
    runToolMicros: round(runToolMicros, 3),
    runToolOverheadMicros: round(runToolMicros - executeOnlyMicros, 3),
    runToolRejectedMicros: round(runToolRejectedMicros, 3),
    runToolForbiddenMicros: round(forbiddenMicros, 3),
    registryLookupMicros: round(lookupMicros, 3),
    registrySpecsOf51Micros: round(specsMicros, 2),
    lookupAndRunMicros: round(lookupAndRunMicros, 3),
    callsPerSecond: Math.round(1_000_000 / lookupAndRunMicros),
  }),
);
