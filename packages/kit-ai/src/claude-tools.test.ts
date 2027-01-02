import { afterEach, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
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
import { askForTools, createFakeProvider } from "./fake.ts";
import { createMemoryLedger } from "./ledger.ts";
import { runToolLoop, type LoopToolRun, type ToolLoopInput } from "./loop.ts";
import { createModelRouter } from "./router.ts";
import { AiProviderError, type AiProvider, type CompletionRequest } from "./types.ts";

const TOKEN = "sk-ant-oat01-THE-SUBSCRIPTION-TOKEN";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

const ran: string[] = [];
/** What each run of the tool was told about being waited for. */
const signals: AbortSignal[] = [];
/** What a run of the tool on a path of these waits for before it answers. */
const waits = new Map<string, (signal: AbortSignal) => Promise<unknown>>();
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
  async execute({ path }, _context, execution) {
    ran.push(path);
    if (execution) signals.push(execution.signal);
    await waits.get(path)?.(execution!.signal);
    if (path === "broken") throw new Error("SECRET-OF-THE-HOST");
    return { text: `contents of ${path}` };
  },
});
const registry = createToolRegistry([readTool]);
afterEach(() => {
  ran.length = 0;
  signals.length = 0;
  waits.clear();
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
    expect(run?.toolList).toMatchObject(registry.specs());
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

    waits.set("1", async () => controller.abort());

    const result = await loop(provider, { signal: controller.signal });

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
      const toolHost = { maxSteps: 8, maxToolCalls: 8, maxToolCallsPerStep: 4, maxToolResultChars: 4000, run: async () => ({ content: "x", isError: false }) };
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

// What the fake does not play: a program that does not wait for an answer, or reads nothing.

const opened = {
  type: "system",
  subtype: "init",
  tools: ["StructuredOutput", "mcp__kit__read_file"],
  mcp_servers: [{ name: "kit" }],
};
const answerStarts = {
  type: "stream_event",
  parent_tool_use_id: null,
  event: {
    type: "message_start",
    message: { model: "claude-sonnet-5-6", usage: { input_tokens: 10, output_tokens: 1 } },
  },
};
const cutShort = {
  type: "stream_event",
  parent_tool_use_id: null,
  event: { type: "message_delta", delta: { stop_reason: "max_tokens" } },
};
const asks = (requestId: string, path: string) => ({
  type: "control_request",
  request_id: requestId,
  request: {
    subtype: "mcp_message",
    server_name: "kit",
    message: {
      jsonrpc: "2.0",
      id: requestId,
      method: "tools/call",
      params: { name: "read_file", arguments: { path } },
    },
  },
});
const cancels = (requestId: string) => ({
  type: "control_cancel_request",
  request_id: requestId,
});

/** Shell commands of a program: a list of lines is written to its output. */
async function program(steps: readonly (string | readonly unknown[])[], options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "claude-program-"));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const commands: string[] = [];
  for (const [index, step] of steps.entries()) {
    if (typeof step === "string") commands.push(step);
    else {
      await Bun.write(
        join(directory, `part${index}`),
        step.map((line) => `${JSON.stringify(line)}\n`).join(""),
      );
      commands.push(`cat "$here/part${index}"`);
    }
  }
  const binaryPath = join(directory, "claude");
  await Bun.write(binaryPath, ["#!/bin/sh", `here='${directory}'`, ...commands, ""].join("\n"));
  await chmod(binaryPath, 0o700);
  const provider = createClaudeSubscriptionProvider({
    token: TOKEN,
    defaultModel: "claude-sonnet-5-6",
    binaryPath,
    temporaryRoot: directory,
    managedSettingsDirectories: [],
    ...options,
  });
  const at = (name: string) => join(directory, name);
  const exists = (name: string) => Bun.file(at(name)).exists();
  return { provider, at, exists, binaryPath };
}
/** Reads the handshake, the request and `count` answers of the host. */
const reads = (count: number) =>
  `i=0; while [ $i -lt ${count + 2} ]; do IFS= read -r line; i=$((i+1)); done`;
const awaits = (name: string) => `until [ -e "$here/${name}" ]; do sleep 0.02; done`;

describe("a run that is over", () => {
  test("by the program ending starts no queued tool", async () => {
    const { provider, at, exists } = await program([
      'echo $$ > "$here/pid"',
      [opened, answerStarts, asks("r1", "a.ts"), asks("r2", "b.ts"), asks("r3", "c.ts")],
      awaits("started"),
      "exit 1",
    ]);
    waits.set("a.ts", async () => {
      await Bun.write(at("started"), "");
      await until(
        async () => (await exists("pid")) && !isAlive(Number(await Bun.file(at("pid")).text())),
      );
      await Bun.sleep(50);
    });

    expect(await loop(provider)).toMatchObject({ ok: false });
    expect(ran).toEqual(["a.ts"]);
  });

  test("by its answer being written starts no queued tool", async () => {
    const { provider, at, exists } = await program([
      [opened, answerStarts, asks("r1", "a.ts"), asks("r2", "b.ts")],
      awaits("started"),
      [finished],
      // Ends once the host has seen the answer and closed the input.
      "cat > /dev/null",
      'touch "$here/closed"',
      // Still alive when the tool returns: only the answer can have ended the run.
      "sleep 0.5",
    ]);
    waits.set("a.ts", async () => {
      await Bun.write(at("started"), "");
      await until(() => exists("closed"));
    });

    expect(await loop(provider)).toMatchObject({ ok: true });
    expect(ran).toEqual(["a.ts"]);
  });

  test("by a cut starts no queued tool", async () => {
    const { provider, at, exists } = await program([
      'echo $$ > "$here/pid"',
      [opened, answerStarts, asks("r1", "a.ts"), asks("r2", "b.ts")],
      awaits("started"),
      [answerStarts, cutShort],
      "exec sleep 60",
    ]);
    waits.set("a.ts", async () => {
      await Bun.write(at("started"), "");
      await until(
        async () => (await exists("pid")) && !isAlive(Number(await Bun.file(at("pid")).text())),
      );
    });

    expect(await loop(provider)).toMatchObject({ ok: false, providerCode: "invalid_response" });
    expect(ran).toEqual(["a.ts"]);
  });

  test("while a hook is still deciding starts no tool", async () => {
    const { provider } = await setUp({ lines: [openingLine, read("a.ts"), finished] });
    const controller = new AbortController();

    const result = await loop(provider, {
      signal: controller.signal,
      middleware: [{ name: "slow", beforeTool: () => controller.abort() }],
    });

    expect(result).toMatchObject({
      ok: false,
      toolRuns: [{ name: "read_file", outcome: "failed" }],
    });
    expect(ran).toEqual([]);
  });

  test("by the program ending tells the running tool, and still waits for it", async () => {
    const { provider, at } = await program(
      [[opened, answerStarts, asks("r1", "a.ts")], awaits("started"), "exit 1"],
      { toolRunTimeoutMs: 4_000 },
    );
    waits.set("a.ts", async (signal) => {
      await Bun.write(at("started"), "");
      await until(() => signal.aborted);
    });

    expect(await loop(provider)).toMatchObject({
      ok: false,
      toolRuns: [{ name: "read_file", outcome: "ok" }],
    });
  });
});

describe("what the program asks", () => {
  test("taken back while it runs is waited for before the next one starts", async () => {
    const { provider, at } = await program([
      [opened, answerStarts, asks("r1", "a.ts")],
      awaits("started"),
      [cancels("r1"), asks("r2", "b.ts")],
      reads(1),
      [finished],
      "cat > /dev/null",
    ]);
    const order: string[] = [];
    waits.set("a.ts", async (signal) => {
      await Bun.write(at("started"), "");
      await until(() => signal.aborted);
      // Still writing after it was told to stop.
      await Bun.sleep(100);
      order.push("a.ts ended");
    });
    waits.set("b.ts", async () => order.push("b.ts started"));

    const result = await loop(provider);

    expect(order).toEqual(["a.ts ended", "b.ts started"]);
    expect(result).toMatchObject({ ok: true, toolRuns: [{ outcome: "ok" }, { outcome: "ok" }] });
  });

  test("taken back before it ran does not run, and while it runs aborts its signal", async () => {
    const { provider, at, exists } = await program(
      [
        [opened, answerStarts, asks("r1", "a.ts"), asks("r2", "b.ts"), cancels("r2")],
        reads(1),
        [asks("r3", "c.ts")],
        awaits("started"),
        [cancels("r3")],
        awaits("aborted"),
        [finished],
        "cat > /dev/null",
      ],
      { toolRunTimeoutMs: 4_000 },
    );
    waits.set("c.ts", async (signal) => {
      await Bun.write(at("started"), "");
      await until(() => signal.aborted);
      await Bun.write(at("aborted"), "");
    });

    expect(await loop(provider)).toMatchObject({ ok: true });
    expect(ran).toEqual(["a.ts", "c.ts"]);
    expect(await exists("aborted")).toBe(true);
  });

  test("twice under one id runs once", async () => {
    const { provider } = await program([
      [opened, answerStarts, asks("r1", "a.ts"), asks("r1", "a.ts")],
      reads(1),
      "sleep 0.2",
      [finished],
      "cat > /dev/null",
    ]);

    expect(await loop(provider)).toMatchObject({ ok: true });
    expect(ran).toEqual(["a.ts"]);
  });

  test("past the tools of one answer is answered with an error, not run", async () => {
    const paths = ["1", "2", "3", "4", "5", "6"];
    const { provider } = await program([
      [opened, answerStarts, ...paths.map((path) => asks(`r${path}`, path))],
      reads(paths.length),
      [finished],
      "cat > /dev/null",
    ]);

    expect(await loop(provider)).toMatchObject({ ok: true });
    expect(ran).toEqual(["1", "2", "3", "4"]);
  });

  test("by a program that stops reading does not take the host down", async () => {
    // The request is read, then the input is closed: the answer to the tool meets a closed pipe.
    const { provider } = await program([
      reads(0),
      "exec 0<&-",
      [opened, answerStarts, asks("r1", "p".repeat(450_000))],
      "sleep 0.5",
      "exit 1",
    ]);

    const result = await loop(provider, { maxToolResultChars: 500_000 });

    expect(result).toMatchObject({ ok: false });
    expect(ran).toHaveLength(1);
  });
});

describe("a run that cannot be trusted or ended", () => {
  test("is refused when it answered without showing its tools", async () => {
    const { provider } = await setUp({ lines: [finished] });
    expect(await loop(provider)).toMatchObject({ ok: false, providerCode: "unavailable" });
  });

  test("returns at its time limit from a tool that never ends", async () => {
    const { provider } = await setUp(
      { lines: [openingLine, read("stuck"), finished] },
      { toolRunTimeoutMs: 500 },
    );
    waits.set("stuck", () => new Promise(() => {}));

    const result = await loop(provider);

    expect(result).toMatchObject({
      ok: false,
      providerCode: "timeout",
      toolRuns: [{ name: "read_file", outcome: "failed" }],
    });
    expect(signals[0]?.aborted).toBe(true);
  });

  test("is stopped at a line without end", async () => {
    const { provider } = await setUp(
      { lines: ["x".repeat(17 * 1024 * 1024)], hangs: true },
      { toolRunTimeoutMs: 4_000 },
    );
    expect(await loop(provider)).toMatchObject({ ok: false, providerCode: "invalid_response" });
  });

  test("is not given to a loop with a beforeModel middleware", async () => {
    const { fake, provider } = await setUp({ lines: [openingLine, finished] });

    const result = await loop(provider, {
      middleware: [{ name: "filter", beforeModel: () => {} }],
    });

    expect(result).toMatchObject({ ok: false, providerCode: "unavailable" });
    expect(await fake.lastRun()).toBeNull();
  });

  test("takes a longer result when the loop allows it, up to what the program keeps", async () => {
    const path = "p".repeat(6_000);
    const script = { lines: [openingLine, read(path), finished] };
    const short = await setUp(script);
    expect((await loop(short.provider)).toolRuns).toMatchObject([{ outcome: "bad_output" }]);

    const long = await setUp(script);
    const result = await loop(long.provider, { maxToolResultChars: 20_000 });
    expect(result.toolRuns).toMatchObject([{ outcome: "ok" }]);
    const run = await long.fake.lastRun();
    expect(run?.toolResults[0]?.content).toContain(path);
    expect(run?.toolList[0]).toMatchObject({
      _meta: { "anthropic/maxResultSizeChars": 20_000 },
    });

    const beyond = await setUp(script);
    expect(await loop(beyond.provider, { maxToolResultChars: 600_000 })).toMatchObject({
      ok: false,
      providerCode: "unavailable",
    });
    expect(await beyond.fake.lastRun()).toBeNull();
  });
});

describe("a loop that another connection started", () => {
  const askToRead = askForTools({ name: "read_file", input: { path: "a.ts" } });
  const routed = (
    api: AiProvider,
    subscription: AiProvider,
    order: string[],
    now?: () => number,
  ) => {
    const providers = { api, subscription };
    return createModelRouter({
      providers,
      routes: {
        main: order.map((provider) => ({
          provider: provider as keyof typeof providers,
          model: "claude-sonnet-5-6",
        })),
      },
      defaultRoute: "main",
      ...(now ? { now } : {}),
    });
  };

  test("is not run again by the subscription it falls back to", async () => {
    const { fake, provider } = await setUp({ lines: [openingLine, read("a.ts"), finished] });
    const api = createFakeProvider();
    api.script(askToRead, new AiProviderError("unavailable", "529"));

    const result = await loop(routed(api, provider, ["api", "subscription"]), {
      request: { ...request, model: "main" },
    });

    expect(result).toMatchObject({ ok: false, providerCode: "unavailable" });
    expect(ran).toEqual(["a.ts"]);
    expect(await fake.lastRun()).toBeNull();
  });

  test("stays on that connection when the subscription is back mid-loop", async () => {
    const { fake, provider } = await setUp({ lines: [openingLine, read("a.ts"), finished] });
    const resting: AiProvider = {
      defaultModel: "claude-sonnet-5-6",
      complete: (() => {
        let calls = 0;
        return async (asked, call) => {
          if (calls++ === 0) throw new AiProviderError("unavailable", "429");
          return provider.complete(asked, call);
        };
      })(),
    };
    const api = createFakeProvider();
    api.script(askToRead, { done: true });
    let clock = 0;

    const result = await loop(
      routed(api, resting, ["subscription", "api"], () => clock),
      // The rest of the subscription ends while the tool runs.
      { request: { ...request, model: "main" }, onToolRun: () => (clock += 60_000) },
    );

    expect(result).toMatchObject({ ok: true });
    expect(ran).toEqual(["a.ts"]);
    expect(await fake.lastRun()).toBeNull();
  });

  test("is not run again when it is resumed on the subscription", async () => {
    const { fake, provider } = await setUp({ lines: [openingLine, read("a.ts"), finished] });
    const api = createFakeProvider();
    api.script(askToRead, { done: true });
    const gated = [{ ...readTool, approve: true }];
    const paused = await loop(api, { tools: gated });
    if (paused.ok || paused.reason !== "approval_required") throw new Error("expected a pause");

    const result = await loop(provider, {
      resume: paused.resume,
      approvals: paused.pendingApprovals.map(({ callId }) => ({
        callId,
        decision: "approve" as const,
        decidedBy: "u1",
      })),
      tools: [readTool],
    });

    expect(result).toMatchObject({ ok: false });
    expect(await fake.lastRun()).toBeNull();
  });
});
