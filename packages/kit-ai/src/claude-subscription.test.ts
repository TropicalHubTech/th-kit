import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFakeClaude,
  failureLines,
  openingLine,
  successLine,
  type FakeClaudeScript,
} from "./claude-fake.ts";
import {
  ClaudeSubscriptionError,
  createClaudeSubscriptionProvider,
} from "./claude-subscription.ts";
import type { AiProviderError, CallOptions, CompletionRequest } from "./types.ts";

const TOKEN = "sk-ant-oat01-THE-SUBSCRIPTION-TOKEN";

const request: CompletionRequest = {
  model: "claude-sonnet-5-5",
  system: "SYSTEM RULES",
  messages: [{ role: "user", content: '{"subject":"TEXT-OF-THE-USER"}' }],
  schemaName: "triage",
  schema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object" },
  maxOutputTokens: 4096,
  temperature: 0,
};

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function setUp(script: FakeClaudeScript, timeoutMs?: number) {
  const fake = await createFakeClaude(script);
  const temporaryRoot = await mkdtemp(join(tmpdir(), "claude-subscription-test-"));
  cleanups.push(fake.remove, () => rm(temporaryRoot, { recursive: true, force: true }));
  const provider = createClaudeSubscriptionProvider({
    token: TOKEN,
    defaultModel: "claude-sonnet-5-5",
    binaryPath: fake.binaryPath,
    temporaryRoot,
    timeoutMs,
  });
  return { fake, temporaryRoot, provider };
}

const answered: FakeClaudeScript = { lines: [openingLine, successLine({ category: "bug" })] };

const failureOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => {
      throw new Error("the call was expected to fail");
    },
    (error: unknown) => error,
  );

describe("an answer watched while it is written", () => {
  const event = (value: Record<string, unknown>) => ({
    type: "stream_event",
    parent_tool_use_id: null,
    event: value,
  });
  const messageStart = (model: string) => event({ type: "message_start", message: { model } });
  const toolStart = event({
    type: "content_block_start",
    index: 1,
    content_block: { type: "tool_use", name: "StructuredOutput" },
  });
  const textStart = event({
    type: "content_block_start",
    index: 1,
    content_block: { type: "text" },
  });
  const written = (text: string) =>
    event({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text } });
  const piece = (partial_json: string) =>
    event({
      type: "content_block_delta",
      index: 1,
      delta: { type: "input_json_delta", partial_json },
    });

  /** Resolves when the listener has been told `text`. */
  function listener() {
    const seen: string[] = [];
    const waiting: { text: string; resolve(): void }[] = [];
    const options: CallOptions = {
      onText(text: string) {
        seen.push(text);
        for (const entry of waiting.filter((item) => item.text === text)) entry.resolve();
      },
    };
    return {
      seen,
      options,
      told: (text: string) =>
        seen.includes(text)
          ? Promise.resolve()
          : new Promise<void>((resolve) => waiting.push({ text, resolve })),
    };
  }

  test("tells the text before the run ends, and the last text is the whole answer", async () => {
    const answer = { action: null, reply: "Hello, how are you today?" };
    const whole = JSON.stringify(answer);
    const cut = whole.indexOf("how");
    const { fake, provider } = await setUp({
      lines: [
        openingLine,
        messageStart("claude-sonnet-5-5"),
        textStart,
        written(whole.slice(0, 9)),
        written(whole.slice(9, cut)),
        // The run is held here: nothing after this exists until it is released.
        written(whole.slice(cut)),
        { ...successLine(answer), structured_output: undefined, result: whole },
      ],
      holdsFromLine: 5,
    });
    const heard = listener();

    const completing = provider.complete(request, heard.options);
    await heard.told(whole.slice(0, cut));

    // The run has not ended, and what is known of the answer already reads.
    expect(heard.seen).toEqual([whole.slice(0, 9), whole.slice(0, cut)]);
    await fake.release();
    const result = await completing;
    expect(heard.seen.at(-1)).toBe(whole);
    expect(JSON.parse(heard.seen.at(-1) ?? "")).toEqual(JSON.parse(result.content));
    expect([result.inputTokens, result.outputTokens]).toEqual([110, 20]);
    // The shape travels in the prompt: the output tool would reach the API in one piece at the end.
    const run = await fake.lastRun();
    expect(run?.argv).not.toContain("--json-schema");
    expect(run?.systemPrompt).toContain("matching this JSON Schema");
  });

  test("a call nobody watches keeps the output tool's schema", async () => {
    const { fake, provider } = await setUp(answered);
    await provider.complete(request);
    const run = await fake.lastRun();
    expect(run?.argv).toContain("--json-schema");
    expect(run?.systemPrompt).toBe("SYSTEM RULES");
  });

  test("a new attempt takes back the text of the one before, and another model's words are never told", async () => {
    const { provider } = await setUp({
      lines: [
        openingLine,
        messageStart("claude-sonnet-5-5"),
        toolStart,
        piece('{"action":null,"reply":"First'),
        messageStart("claude-sonnet-5-5"),
        toolStart,
        piece('{"action":null,"reply":"Second"}'),
        messageStart("claude-haiku-5-5"),
        toolStart,
        piece('{"action":null,"reply":"Another"}'),
        successLine({ action: null, reply: "Second" }),
      ],
    });
    const heard = listener();

    await provider.complete(request, heard.options);

    expect(heard.seen).toEqual([
      '{"action":null,"reply":"First',
      "",
      '{"action":null,"reply":"Second"}',
      "",
    ]);
  });

  test("a model the caller says is the same one is told, and a listener that throws breaks nothing", async () => {
    const fake = await createFakeClaude({
      lines: [
        openingLine,
        messageStart("alias-of-the-model"),
        toolStart,
        piece('{"reply":"Hi"}'),
        successLine({ reply: "Hi" }),
      ],
    });
    cleanups.push(fake.remove);
    const provider = createClaudeSubscriptionProvider({
      token: TOKEN,
      defaultModel: "claude-sonnet-5-5",
      binaryPath: fake.binaryPath,
      isSameModel: (served) => served === "alias-of-the-model",
    });
    let calls = 0;

    const result = await provider.complete(request, {
      onText: () => {
        calls += 1;
        throw new Error("the listener broke");
      },
    });

    expect(calls).toBe(1);
    expect(JSON.parse(result.content)).toEqual({ reply: "Hi" });
  });

  test("a run that fails after writing leaves what it wrote to whoever listened", async () => {
    const { provider } = await setUp({
      lines: [
        openingLine,
        messageStart("claude-sonnet-5-5"),
        toolStart,
        piece('{"action":null,"reply":"Up to here'),
        ...failureLines({ error: "overloaded", status: 529 }).slice(1),
      ],
    });
    const heard = listener();

    const error = await failureOf(provider.complete(request, heard.options));

    expect((error as AiProviderError).code).toBe("unavailable");
    expect(heard.seen).toEqual(['{"action":null,"reply":"Up to here']);
  });
});

describe("what the child process is given", () => {
  test("a fixed environment with the token, and nothing of the caller's", async () => {
    const { fake, temporaryRoot, provider } = await setUp(answered);
    process.env.ANTHROPIC_API_KEY = "must-not-travel";
    try {
      await provider.complete(request);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
    const run = await fake.lastRun();
    // The exact list: an inherited ANTHROPIC_API_KEY would outrank the subscription's token without a sign.
    expect(Object.keys(run?.env ?? {}).sort()).toEqual([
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
      "HOME",
      "LANG",
      "PATH",
      "TMPDIR",
      "TZ",
    ]);
    expect(run?.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(run?.env.PATH).toBe("/usr/bin:/bin");
    for (const name of ["HOME", "CLAUDE_CONFIG_DIR", "TMPDIR"])
      expect(run?.env[name]?.startsWith(temporaryRoot)).toBe(true);
  });

  // The text comes from the client, and an `@path` in it attaches a file with no tool call, so no permission or hook stops it.
  test("nothing that would pull files or notes into the request on the word of a client's text", async () => {
    const { fake, provider } = await setUp(answered);
    await provider.complete(request);
    const run = await fake.lastRun();
    for (const name of ["ATTACHMENTS", "FILE_MENTIONS", "AUTO_MEMORY", "CLAUDE_MDS"])
      expect([name, run?.env[`CLAUDE_CODE_DISABLE_${name}`]]).toEqual([name, "1"]);
  });

  test("the isolation flags, the request out of the arguments and the token never in them", async () => {
    const { fake, temporaryRoot, provider } = await setUp(answered);
    await provider.complete(request);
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
    expect(valueOf("--disallowedTools")).toBe("mcp__*");
    expect(valueOf("--permission-mode")).toBe("dontAsk");
    expect(valueOf("--model")).toBe("claude-sonnet-5-5");
    // Without the dialect key, which the binary refuses.
    expect(JSON.parse(valueOf("--json-schema") ?? "")).toEqual({ type: "object" });
    // `--bare` would ignore the subscription's token.
    expect(argv).not.toContain("--bare");
    const joined = argv.join(" ");
    expect(joined).not.toContain(TOKEN);
    expect(joined).not.toContain("TEXT-OF-THE-USER");
    expect(joined).not.toContain("SYSTEM RULES");
    expect(run?.stdin).toBe('{"subject":"TEXT-OF-THE-USER"}');
    expect(run?.systemPrompt).toBe("SYSTEM RULES");
    expect(run?.configEntries).toEqual([]);
    expect(run?.workEntries).toEqual([]);
    expect(run?.cwd.startsWith(temporaryRoot)).toBe(true);
    expect(await readdir(temporaryRoot)).toEqual([]);
  });

  test("the caller's effort, thinking budget and input (a stream-json message) are what the binary gets", async () => {
    const fake = await createFakeClaude(answered);
    cleanups.push(fake.remove);
    const provider = createClaudeSubscriptionProvider({
      token: TOKEN,
      defaultModel: "claude-sonnet-5-5",
      binaryPath: fake.binaryPath,
      effort: () => "high",
      thinkingBudget: ({ maxOutputTokens }) => maxOutputTokens / 2,
      input: () => ({ text: '{"type":"user"}\n', isStreamJson: true }),
    });

    await provider.complete(request);

    const run = await fake.lastRun();
    const argv = run?.argv ?? [];
    expect(argv[argv.indexOf("--effort") + 1]).toBe("high");
    expect(argv[argv.indexOf("--input-format") + 1]).toBe("stream-json");
    expect(run?.env.MAX_THINKING_TOKENS).toBe("2048");
    expect(run?.stdin).toBe('{"type":"user"}\n');
  });
});

describe("what the caller adds to the environment of the binary", () => {
  test("goes to the child with the fixed environment, never in place of one of its own keys", async () => {
    const fake = await createFakeClaude(answered);
    cleanups.push(fake.remove);
    const provider = createClaudeSubscriptionProvider({
      token: TOKEN,
      defaultModel: "claude-sonnet-5-5",
      binaryPath: fake.binaryPath,
      environment: () => ({ FORCE_PROMPT_CACHING_5M: "1", CLAUDE_CODE_OAUTH_TOKEN: "other" }),
    });

    await provider.complete(request);

    const run = await fake.lastRun();
    expect(run?.env.FORCE_PROMPT_CACHING_5M).toBe("1");
    expect(run?.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(run?.env.CLAUDE_CODE_DISABLE_ATTACHMENTS).toBe("1");
  });
});

describe("how a run is settled when the caller brings no settle", () => {
  test("the structured output as the content, with every input token counted, cached ones included", async () => {
    const { provider } = await setUp(answered);
    const result = await provider.complete(request);
    expect(JSON.parse(result.content)).toEqual({ category: "bug" });
    expect([result.model, result.inputTokens, result.outputTokens]).toEqual([
      "claude-sonnet-5-5",
      110,
      20,
    ]);
  });

  test("a refusal of the subscription is `refused`, and an overload with nothing billed is `unavailable`", async () => {
    const refused = await setUp({
      lines: failureLines({ error: "authentication_failed", status: 401 }),
    });
    expect(((await failureOf(refused.provider.complete(request))) as AiProviderError).code).toBe(
      "refused",
    );
    const overloaded = await setUp({ lines: failureLines({ error: "overloaded", status: 529 }) });
    expect(((await failureOf(overloaded.provider.complete(request))) as AiProviderError).code).toBe(
      "unavailable",
    );
  });

  test("a failure after the model billed turns may have been charged", async () => {
    const lines = failureLines({ error: "overloaded", status: 529 }) as Record<string, unknown>[];
    const usage = { "claude-sonnet-5-5": { inputTokens: 100, outputTokens: 5 } };
    const { provider } = await setUp({
      lines: [...lines.slice(0, -1), { ...lines.at(-1), modelUsage: usage }],
    });
    expect(((await failureOf(provider.complete(request))) as AiProviderError).code).toBe(
      "invalid_response",
    );
  });

  test("a run that ends with no result may have run, unless the binary never opened", async () => {
    const opened = await setUp({ lines: [openingLine] });
    expect(((await failureOf(opened.provider.complete(request))) as AiProviderError).code).toBe(
      "invalid_response",
    );
    const silent = await setUp({ lines: [], exitCode: 1 });
    expect(await failureOf(silent.provider.complete(request))).toMatchObject({
      reason: "not_ready",
    });
  });
});

describe("a call the binary cannot serve", () => {
  test("a binary that is not there is not ready", async () => {
    const missing = createClaudeSubscriptionProvider({
      token: TOKEN,
      defaultModel: "m",
      binaryPath: "/nowhere/claude",
    });
    const error = await failureOf(missing.complete(request));
    expect(error).toBeInstanceOf(ClaudeSubscriptionError);
    expect(error).toMatchObject({ reason: "not_ready", code: "unavailable" });
  });

  test("a machine with an administrator's policy is not used: the flags cannot switch it off", async () => {
    const { fake, temporaryRoot } = await setUp(answered);
    const provider = createClaudeSubscriptionProvider({
      token: TOKEN,
      defaultModel: "m",
      binaryPath: fake.binaryPath,
      managedSettingsDirectories: [temporaryRoot],
    });
    expect(await failureOf(provider.complete(request))).toMatchObject({ reason: "not_ready" });
    expect(await fake.lastRun()).toBeNull();
  });

  test("a request that needs tools is not run without them", async () => {
    const { fake, provider } = await setUp(answered);
    const tools = [{ name: "search", description: "Search.", inputSchema: { type: "object" } }];
    expect(await failureOf(provider.complete({ ...request, tools }))).toMatchObject({
      reason: "not_ready",
    });
    expect(await fake.lastRun()).toBeNull();
  });
});

describe("a run that does not end", () => {
  test("is killed at the time limit and leaves nothing behind", async () => {
    const { provider, temporaryRoot } = await setUp({ lines: [openingLine], hangs: true }, 300);
    const error = await failureOf(provider.complete(request));
    expect(error).toMatchObject({ code: "timeout", reason: "deadline" });
    expect(await readdir(temporaryRoot)).toEqual([]);
  });

  test("is killed when the call is aborted, and that is told apart from the time limit", async () => {
    const { fake, provider } = await setUp({ lines: [openingLine], hangs: true });
    const controller = new AbortController();
    const outcome = failureOf(provider.complete(request, { signal: controller.signal }));
    // Aborted once the child is up.
    while ((await fake.lastRun()) === null) await Bun.sleep(5);
    controller.abort();
    expect(await outcome).toMatchObject({ code: "timeout", reason: "aborted" });
  });
});

describe("an answer cut at the output limit", () => {
  const streamed = (event: Record<string, unknown>) => ({ type: "stream_event", event });
  const cutAnswer = [
    openingLine,
    streamed({
      type: "message_start",
      message: { model: "claude-sonnet-5-5", usage: { input_tokens: 100 } },
    }),
    streamed({ type: "content_block_start", content_block: { type: "thinking" } }),
    streamed({
      type: "message_delta",
      delta: { stop_reason: "max_tokens" },
      usage: { output_tokens: 16_000 },
    }),
  ];

  // The binary would ask the same again three more times: the run is stopped instead, so the call never waits for them.
  test("ends the run at once, and what it used is handed to settle", async () => {
    const fake = await createFakeClaude({ lines: cutAnswer, hangs: true });
    cleanups.push(fake.remove);
    const provider = createClaudeSubscriptionProvider({
      token: TOKEN,
      defaultModel: "m",
      binaryPath: fake.binaryPath,
      timeoutMs: 30_000,
      settle: ({ isCut, answers }) => ({
        content: isCut ? "cut" : "whole",
        model: answers[0]?.model ?? "",
        inputTokens: answers[0]?.usage.input_tokens ?? null,
        outputTokens: answers[0]?.usage.output_tokens ?? null,
      }),
    });

    const result = await provider.complete(request);

    expect([result.content, result.model, result.inputTokens, result.outputTokens]).toEqual([
      "cut",
      "claude-sonnet-5-5",
      100,
      16_000,
    ]);
  });

  test("with no settle of the caller's is an invalid response, which may have been charged", async () => {
    const { provider } = await setUp({ lines: cutAnswer, hangs: true }, 30_000);
    expect(((await failureOf(provider.complete(request))) as AiProviderError).code).toBe(
      "invalid_response",
    );
  });
});
