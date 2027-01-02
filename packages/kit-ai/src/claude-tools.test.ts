import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry, defineTool } from "@tropicalhub/kit-tools";
import { answer, defineAssistant, provisionAssistants } from "./assistant.ts";
import {
  createFakeClaude,
  failureLines,
  fakeToolCall,
  openingLine,
  successLine,
  type FakeClaudeScript,
} from "./claude-fake.ts";
import {
  createClaudeSubscriptionProvider,
  type ClaudeSubscriptionOptions,
} from "./claude-subscription.ts";
import { coveredProvider } from "./connections.ts";
import { createMemoryLedger } from "./ledger.ts";
import { runToolLoop, type LoopToolRun, type ToolLoopInput } from "./loop.ts";
import type { AiProvider, CompletionRequest } from "./types.ts";

const TOKEN = "sk-ant-oat01-THE-SUBSCRIPTION-TOKEN";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const ran: string[] = [];
const readTool = defineTool<{ path: string }, { text: string }>({
  name: "read_file",
  description: "Reads a file of the project.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["path"],
    properties: { path: { type: "string" } },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string" } },
  },
  async execute({ path }) {
    ran.push(path);
    if (path === "broken") throw new Error("SECRET-OF-THE-HOST");
    return { text: `contents of ${path}` };
  },
});
const registry = createToolRegistry([readTool]);
afterEach(() => {
  ran.length = 0;
});

const request: CompletionRequest = {
  model: "claude-sonnet-5-6",
  system: "SYSTEM RULES",
  messages: [{ role: "user", content: "TEXT-OF-THE-USER" }],
  schemaName: "report",
  schema: { type: "object" },
  maxOutputTokens: 4096,
  temperature: 0,
  tools: registry.specs(),
};

async function setUp(script: FakeClaudeScript, options: Partial<ClaudeSubscriptionOptions> = {}) {
  const fake = await createFakeClaude(script);
  const temporaryRoot = await mkdtemp(join(tmpdir(), "claude-tools-test-"));
  cleanups.push(fake.remove, () => rm(temporaryRoot, { recursive: true, force: true }));
  const provider = createClaudeSubscriptionProvider({
    token: TOKEN,
    defaultModel: "claude-sonnet-5-6",
    binaryPath: fake.binaryPath,
    temporaryRoot,
    ...options,
  });
  return { fake, temporaryRoot, provider };
}

const loop = (provider: AiProvider, extra: Partial<ToolLoopInput> = {}) =>
  runToolLoop({
    provider,
    request,
    tools: registry.all(),
    toolContext: { principal: null },
    maxSteps: 8,
    budgetMicros: 1_000_000_000,
    ...extra,
  });

const read = (path: string) => fakeToolCall("read_file", { path });
const finished = successLine({ done: true });

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (condition: () => boolean | Promise<boolean>) => {
  while (!(await condition())) await Bun.sleep(10);
};

describe("a run with tools on a subscription", () => {
  test("runs the host's tool, hands its result back and counts the whole run", async () => {
    const { fake, provider } = await setUp({
      lines: [openingLine, read("a.ts"), read("b.ts"), finished],
    });
    const events: string[] = [];

    const result = await loop(provider, {
      onToolStart: ({ name, step }) => events.push(`start ${name} ${step}`),
      onToolRun: ({ name, step, outcome }) => events.push(`${outcome} ${name} ${step}`),
    });

    expect(result).toMatchObject({ ok: true, inputTokens: 110, outputTokens: 20, steps: 2 });
    expect(events).toEqual([
      "start read_file 1",
      "ok read_file 1",
      "start read_file 2",
      "ok read_file 2",
    ]);
    const run = await fake.lastRun();
    expect(run?.toolList).toEqual(registry.specs());
    expect(run?.toolResults.map((entry) => entry.isError)).toEqual([false, false]);
    expect(run?.toolResults[0]?.content).toContain("contents of a.ts");
  });

  test("an input outside the schema never reaches the handler, and a failing handler ends nothing", async () => {
    const { fake, provider } = await setUp({
      lines: [
        openingLine,
        fakeToolCall("read_file", { path: 7, extra: true }),
        read("broken"),
        read("a.ts"),
        finished,
      ],
    });
    const runs: LoopToolRun[] = [];

    const result = await loop(provider, { onToolRun: (entry) => runs.push(entry) });

    expect(result.ok).toBe(true);
    expect(ran).toEqual(["broken", "a.ts"]);
    expect(runs.map((entry) => entry.outcome)).toEqual(["bad_input", "failed", "ok"]);
    const results = (await fake.lastRun())?.toolResults ?? [];
    expect(results.map((entry) => entry.isError)).toEqual([true, true, false]);
    expect(results[1]?.content).not.toContain("SECRET-OF-THE-HOST");
  });

  test("a tool the host did not offer is not run", async () => {
    const other = defineTool({ ...readTool, name: "delete_file" });
    const { provider } = await setUp({
      lines: [openingLine, fakeToolCall("delete_file", { path: "a.ts" }), finished],
    });

    await loop(provider, { tools: [readTool, other] });

    expect(ran).toEqual([]);
  });

  test("the same assistant answers on it, and the ledger gets its tokens at no cost", async () => {
    const { provider } = await setUp({ lines: [openingLine, read("a.ts"), finished] });
    const assistant = defineAssistant({
      key: "reader",
      instructions: "Read and report.",
      audience: "public",
      schemaName: "report",
      output: { schema: { type: "object" }, validate: (raw) => ({ ok: true, value: raw }) },
      tools: [{ tool: readTool }],
      limits: { maxSteps: 3, maxOutputTokens: 1000, temperature: 0, historyLimit: 0 },
      defaults: {
        enabled: true,
        monthlyCeilingUsdMicros: 5_000_000,
        scopeCeilingUsdMicros: 1_000_000,
        subjectHourlyLimit: 10,
        subjectDailyLimit: 20,
      },
    });
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [assistant]);

    const result = await answer(
      assistant,
      { provider: coveredProvider(provider), ledger },
      { reference: "message:1", question: "What is in a.ts?", context: { principal: null } },
    );

    expect(result).toMatchObject({
      ok: true,
      usage: { inputTokens: 110, outputTokens: 20, costMicros: 0 },
    });
    expect(ran).toEqual(["a.ts"]);
  });

  test("the input of a tool is never told as the text of the answer", async () => {
    const { provider } = await setUp({ lines: [openingLine, read("a.ts"), finished] });
    const told: string[] = [];

    await loop(provider, { onText: (text) => told.push(text) });

    expect(told.join("")).not.toContain("a.ts");
  });
});

describe("what a run with tools can reach", () => {
  test("only the host's tools: no built-in, setting, server or memory of the machine", async () => {
    const { fake, temporaryRoot, provider } = await setUp({ lines: [openingLine, finished] });
    process.env.ANTHROPIC_API_KEY = "must-not-travel";
    try {
      await loop(provider);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
    const run = await fake.lastRun();
    const argv = run?.argv ?? [];
    const valueOf = (flag: string) => argv[argv.indexOf(flag) + 1];
    for (const flag of [
      "-p",
      "--safe-mode",
      "--restricted",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--no-chrome",
    ])
      expect(argv).toContain(flag);
    expect(valueOf("--tools")).toBe("");
    expect(valueOf("--setting-sources")).toBe("");
    expect(valueOf("--permission-mode")).toBe("dontAsk");
    expect(valueOf("--permission-prompts")).toBe("none");
    expect(valueOf("--allowedTools")).toBe("mcp__kit__read_file");
    expect(argv.filter((flag) => flag === "--mcp-config")).toHaveLength(1);
    // A server with no command and no address: there is nothing it could start or call but the host.
    expect(JSON.parse(valueOf("--mcp-config") ?? "")).toEqual({
      mcpServers: { kit: { type: "sdk", name: "kit" } },
    });
    expect(argv).not.toContain("--dangerously-skip-permissions");
    expect(Object.keys(run?.env ?? {}).sort()).toEqual([
      "CLAUDE_CODE_DISABLE_ARTIFACT",
      "CLAUDE_CODE_DISABLE_ATTACHMENTS",
      "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
      "CLAUDE_CODE_DISABLE_BACKGROUND_TASKS",
      "CLAUDE_CODE_DISABLE_CLAUDE_MDS",
      "CLAUDE_CODE_DISABLE_FILE_MENTIONS",
      "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
      "CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL",
      "CLAUDE_CODE_DISABLE_TERMINAL_TITLE",
      "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
      "CLAUDE_CODE_MAX_RETRIES",
      "CLAUDE_CODE_MAX_TURNS",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CODE_SKIP_PROMPT_HISTORY",
      "CLAUDE_CONFIG_DIR",
      "DISABLE_AUTOUPDATER",
      "ENABLE_CLAUDEAI_MCP_SERVERS",
      "ENABLE_TOOL_SEARCH",
      "HOME",
      "LANG",
      "MCP_CONNECTION_NONBLOCKING",
      "PATH",
      "TMPDIR",
      "TZ",
    ]);
    expect(argv.join(" ")).not.toContain(TOKEN);
    expect(argv.join(" ")).not.toContain("TEXT-OF-THE-USER");
    expect(run?.stdin).toContain("TEXT-OF-THE-USER");
    expect(run?.configEntries).toEqual([]);
    expect(run?.workEntries).toEqual([]);
    expect(await readdir(temporaryRoot)).toEqual([]);
  });

  test("a run that opens with anything else, or without the host's tools, is ended", async () => {
    const own = "mcp__kit__read_file";
    for (const opened of [
      { tools: [own, "Bash"], mcp_servers: [{ name: "kit" }] },
      { tools: [own, "mcp__other__read"], mcp_servers: [{ name: "kit" }] },
      { tools: [own], mcp_servers: [{ name: "kit" }, { name: "other" }] },
      { tools: ["StructuredOutput"], mcp_servers: [] },
    ]) {
      const { provider } = await setUp({
        lines: [{ ...openingLine, ...opened }, read("a.ts"), finished],
      });
      const result = await loop(provider);
      expect(result).toMatchObject({ ok: false, providerCode: "unavailable" });
    }
    expect(ran).toEqual([]);
  });

  test("a machine with an administrator's policy is not used", async () => {
    const { fake, temporaryRoot } = await setUp({ lines: [openingLine, finished] });
    const provider = createClaudeSubscriptionProvider({
      token: TOKEN,
      defaultModel: "m",
      binaryPath: fake.binaryPath,
      managedSettingsDirectories: [temporaryRoot],
    });
    expect(await loop(provider)).toMatchObject({ ok: false, providerCode: "unavailable" });
    expect(await fake.lastRun()).toBeNull();
  });

  test("a tool that waits for a person is never run by the binary's loop", async () => {
    const guarded = defineTool({ ...readTool, name: "edit_file", approve: true });
    const { fake, provider } = await setUp({ lines: [openingLine, read("a.ts"), finished] });

    const result = await loop(provider, { tools: [readTool, guarded] });

    expect(result).toMatchObject({ ok: false, providerCode: "unavailable" });
    expect(await fake.lastRun()).toBeNull();
    expect(ran).toEqual([]);
  });
});

describe("the limits of a run with tools", () => {
  const four: FakeClaudeScript = {
    lines: [openingLine, read("1"), read("2"), read("3"), read("4"), finished],
  };

  test.each([
    ["tool calls", { maxToolCalls: 2 }, "step_limit"],
    ["model calls", { maxSteps: 3 }, "step_limit"],
    ["tokens", { maxTokens: 40 }, "budget"],
  ] as const)("stop it at the %s, with what it used", async (_name, limit, reason) => {
    const { fake, provider } = await setUp(four);

    const result = await loop(provider, limit);

    expect(result).toMatchObject({ ok: false, reason });
    expect(ran).toEqual(["1", "2"]);
    expect(result.inputTokens).toBe(30);
    expect(result.outputTokens).toBe(15);
    expect(isAlive((await fake.lastRun())?.pid ?? 0)).toBe(false);
  });

  test("a covered connection is charged nothing for a run that was stopped", async () => {
    const { provider } = await setUp(four);
    const result = await loop(coveredProvider(provider), { maxToolCalls: 1 });
    expect([result.costMicros, result.inputTokens]).toEqual([0, 20]);
  });

  test("a failure after a tool ran is never one that sends the work to another connection", async () => {
    for (const shape of [
      { error: "overloaded", status: 529 },
      { error: "authentication_failed", status: 401 },
    ]) {
      const { provider } = await setUp({
        lines: [openingLine, read("a.ts"), ...failureLines(shape).slice(1)],
      });
      expect(await loop(provider)).toMatchObject({ ok: false, providerCode: "invalid_response" });
    }
  });
});

describe("a run with tools that is stopped", () => {
  test("by the caller kills the child and runs no further tool", async () => {
    const controller = new AbortController();
    const { fake, temporaryRoot, provider } = await setUp({
      lines: [openingLine, read("1"), read("2")],
      hangs: true,
    });

    const result = await loop(provider, {
      signal: controller.signal,
      onToolStart: () => controller.abort(),
    });

    expect(result).toMatchObject({ ok: false, providerCode: "timeout" });
    expect(ran).toEqual(["1"]);
    expect(isAlive((await fake.lastRun())?.pid ?? 0)).toBe(false);
    expect(await readdir(temporaryRoot)).toEqual([]);
  });

  test("by its time limit is a timeout", async () => {
    const { provider } = await setUp(
      { lines: [openingLine], hangs: true },
      { toolRunTimeoutMs: 300 },
    );
    expect(await loop(provider)).toMatchObject({ ok: false, providerCode: "timeout" });
  });

  test("with its host killed leaves no child and no directory", async () => {
    const { fake, temporaryRoot } = await setUp({
      lines: [openingLine, read("a.ts")],
      hangs: true,
    });
    const host = join(temporaryRoot, "..", `host-${crypto.randomUUID()}.ts`);
    cleanups.push(() => rm(host, { force: true }));
    const source = (name: string) => JSON.stringify(join(import.meta.dir, name));
    await Bun.write(
      host,
      `import { createClaudeSubscriptionProvider } from ${source("claude-subscription.ts")};
      const provider = createClaudeSubscriptionProvider(${JSON.stringify({ token: TOKEN, defaultModel: "m", binaryPath: fake.binaryPath, temporaryRoot })});
      const toolHost = { maxSteps: 8, maxToolCalls: 8, run: async () => ({ content: "x", isError: false }) };
      await provider.complete(${JSON.stringify(request)}, { toolHost });`,
    );
    const child = Bun.spawn([process.execPath, host], { stdout: "ignore", stderr: "inherit" });
    cleanups.push(async () => child.kill("SIGKILL"));
    // The tool was answered, so the run is well under way.
    await until(async () => (await fake.lastRun())?.toolResults.length === 1);
    const { pid } = (await fake.lastRun())!;
    expect(isAlive(pid)).toBe(true);

    child.kill("SIGKILL");
    await child.exited;

    await until(() => !isAlive(pid));
    await until(async () => (await readdir(temporaryRoot)).length === 0);
  });
});
