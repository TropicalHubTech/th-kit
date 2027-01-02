import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createToolRegistry, defineTool } from "@tropicalhub/kit-tools";
import { createAnthropicProvider } from "./anthropic.ts";
import { answer, defineAssistant, provisionAssistants } from "./assistant.ts";
import {
  createFakeClaude,
  failureLines,
  fakeToolCall,
  openingLine,
  type FakeClaudeScript,
} from "./claude-fake.ts";
import { createClaudeSubscriptionProvider } from "./claude-subscription.ts";
import { coveredProvider } from "./connections.ts";
import { createFakeProvider } from "./fake.ts";
import { createGatewayProvider } from "./gateway.ts";
import { createMemoryLedger } from "./ledger.ts";
import { runToolLoop } from "./loop.ts";
import { createPricing, FALLBACK_PRICE } from "./pricing.ts";
import { createModelRouter } from "./router.ts";
import { createSubagentTool, runSubagents, SubagentError } from "./subagents.ts";
import { AiProviderError, type AiProvider, type CompletionRequest } from "./types.ts";

const request: CompletionRequest = {
  model: "claude-sonnet-5-6",
  system: "rules",
  messages: [{ role: "user", content: "hi" }],
  schemaName: "answer",
  schema: { type: "object" },
  maxOutputTokens: 100,
  temperature: 0,
};

const failureOf = async (promise: Promise<unknown>): Promise<AiProviderError> => {
  try {
    await promise;
  } catch (error) {
    return error as AiProviderError;
  }
  throw new Error("the call was expected to fail");
};

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function subscription(script: FakeClaudeScript) {
  const fake = await createFakeClaude(script);
  const temporaryRoot = await mkdtemp(join(tmpdir(), "claude-limit-test-"));
  cleanups.push(fake.remove, () => rm(temporaryRoot, { recursive: true, force: true }));
  return createClaudeSubscriptionProvider({
    token: "sk-ant-oat01-THE-SUBSCRIPTION-TOKEN",
    defaultModel: request.model,
    binaryPath: fake.binaryPath,
    temporaryRoot,
  });
}

const RESETS_AT_SECONDS = 4_000_000_000;
const rejected = (rateLimitType?: string, resetsAt?: number) => ({
  status: "rejected",
  ...(resetsAt === undefined ? {} : { resetsAt }),
  ...(rateLimitType === undefined ? {} : { rateLimitType }),
});
const billed = (lines: unknown[]) => [
  ...lines.slice(0, -1),
  {
    ...(lines.at(-1) as object),
    modelUsage: { [request.model]: { inputTokens: 100, outputTokens: 5 } },
  },
];

describe("the limit of a subscription", () => {
  test("says until when and of which window, and is not an overload", async () => {
    const provider = await subscription({
      lines: failureLines({
        error: "rate_limit",
        status: 429,
        rateLimit: rejected("seven_day_opus", RESETS_AT_SECONDS),
      }),
    });
    const error = await failureOf(provider.complete(request));
    expect(error).toMatchObject({
      code: "unavailable",
      isUsageLimit: true,
      retryAt: RESETS_AT_SECONDS * 1000,
      limitWindow: "seven_day_opus",
    });

    const busy = await subscription({ lines: failureLines({ error: "overloaded", status: 529 }) });
    const overload = await failureOf(busy.complete(request));
    expect([overload.isUsageLimit, overload.retryAt, overload.limitWindow]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("is known without an hour, and without any other sign of it", async () => {
    for (const shape of [{ apiError: "usage_limit_reached" }, { rateLimit: rejected() }]) {
      const provider = await subscription({ lines: failureLines(shape) });
      const error = await failureOf(provider.complete(request));
      expect(error).toMatchObject({ code: "unavailable", isUsageLimit: true });
      expect(error.retryAt).toBeUndefined();
    }
  });

  test("a window that extra usage goes on serving is not a limit", async () => {
    const failing = async (extra: object, rateLimitType = "five_hour", apiError?: string) => {
      const provider = await subscription({
        lines: failureLines({
          error: "rate_limit",
          status: 429,
          ...(apiError ? { apiError } : {}),
          rateLimit: { ...rejected(rateLimitType, RESETS_AT_SECONDS), ...extra },
        }),
      });
      return failureOf(provider.complete(request));
    };
    for (const serving of [
      { overageStatus: "allowed", isUsingOverage: true },
      { overageStatus: "allowed_warning" },
      { isUsingOverage: true },
    ]) {
      const error = await failing(serving);
      expect([error.code, error.isUsageLimit, error.retryAt]).toEqual([
        "unavailable",
        undefined,
        undefined,
      ]);
    }
    const limit = { isUsageLimit: true, retryAt: RESETS_AT_SECONDS * 1000 };
    for (const refused of [
      { overageStatus: "rejected" },
      { overageStatus: "rejected", isUsingOverage: true },
    ])
      expect(await failing(refused)).toMatchObject(limit);
    // Extra usage is offered there, not in use.
    const offered = await failing({ overageStatus: "allowed" }, "seven_day_overage_included");
    expect(offered).toMatchObject(limit);
    // The program's own word that it stopped at a limit is taken over what the window says.
    const stopped = await failing({ overageStatus: "allowed" }, "five_hour", "usage_limit_reached");
    expect(stopped).toMatchObject(limit);
  });

  test("a failed run says the tokens it used, and one that billed may have been charged", async () => {
    const provider = await subscription({
      lines: billed(failureLines({ rateLimit: rejected("five_hour", RESETS_AT_SECONDS) })),
    });
    const error = await failureOf(provider.complete(request));
    expect(error).toMatchObject({
      code: "invalid_response",
      isUsageLimit: true,
      spent: { inputTokens: 100, outputTokens: 5, steps: 1 },
    });
  });

  test("survives the wrapper of a run where a tool already ran, and reaches the loop", async () => {
    const read = defineTool<Record<string, never>, Record<string, never>>({
      name: "read_file",
      description: "Reads.",
      access: "public",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
      outputSchema: { type: "object" },
      execute: async () => ({}),
    });
    const tools = createToolRegistry([read]);
    const script = {
      lines: [
        openingLine,
        fakeToolCall("read_file", {}),
        ...failureLines({ rateLimit: rejected("five_hour", RESETS_AT_SECONDS) }).slice(1),
      ],
    };
    let thrown: AiProviderError | undefined;
    const provider = await subscription(script);
    const watched: AiProvider = {
      defaultModel: provider.defaultModel,
      complete: async (asked, call) => {
        try {
          return await provider.complete(asked, call);
        } catch (error) {
          thrown = error as AiProviderError;
          throw error;
        }
      },
    };
    const result = await runToolLoop({
      provider: watched,
      request: { ...request, tools: tools.specs() },
      tools: tools.all(),
      toolContext: { principal: null },
      maxSteps: 4,
      budgetMicros: 1_000_000_000,
    });
    const limit = {
      isUsageLimit: true,
      retryAt: RESETS_AT_SECONDS * 1000,
      limitWindow: "five_hour",
    };
    expect(thrown).toMatchObject({ code: "invalid_response", ...limit });
    expect(result).toMatchObject({ ok: false, providerCode: "invalid_response", ...limit });
  });
});

describe("Retry-After of a 429", () => {
  const providers = (status: number, retryAfter: string): AiProvider[] => {
    const send = (async () =>
      new Response("{}", {
        status,
        headers: { "Retry-After": retryAfter },
      })) as unknown as typeof fetch;
    return [
      createGatewayProvider({
        apiKey: "k",
        url: "https://gateway.test/chat",
        defaultModel: "m",
        fetch: send,
      }),
      createAnthropicProvider({ apiKey: "k", defaultModel: "m", fetch: send }),
    ];
  };

  test("is read as seconds or as a date", async () => {
    for (const provider of providers(429, "120")) {
      const before = Date.now();
      const error = await failureOf(provider.complete(request));
      expect(error.code).toBe("unavailable");
      expect(error.retryAt).toBeGreaterThanOrEqual(before + 120_000);
      expect(error.retryAt).toBeLessThanOrEqual(Date.now() + 120_000);
    }
    for (const provider of providers(429, "Wed, 21 Oct 2093 07:28:00 GMT"))
      expect((await failureOf(provider.complete(request))).retryAt).toBe(
        Date.UTC(2093, 9, 21, 7, 28),
      );
  });

  test("is not an hour when it names none to wait for, or when the status is not 429", async () => {
    const cases = [
      [429, "0"],
      [429, "soon"],
      [429, "-5"],
      [429, "Wed, 21 Oct 2015 07:28:00 GMT"],
      [429, "9".repeat(40)],
      [503, "120"],
    ] as const;
    for (const [status, header] of cases)
      for (const provider of providers(status, header))
        expect((await failureOf(provider.complete(request))).retryAt).toBeUndefined();
  });
});

describe("the limit through what wraps a provider", () => {
  const limit = { isUsageLimit: true, retryAt: 4_000_000_000_000, limitWindow: "five_hour" };
  const limited = () => Object.assign(new AiProviderError("unavailable"), limit);
  const pricing = createPricing({ fallback: FALLBACK_PRICE });
  const assistant = defineAssistant<string>({
    key: "limited",
    schemaName: "reply",
    audience: "public",
    instructions: "Answer.",
    tools: [],
    output: {
      schema: { type: "object" },
      validate: (raw) => ({ ok: true, value: raw }),
    },
    limits: { maxSteps: 1, maxOutputTokens: 100, temperature: 0, historyLimit: 1 },
    defaults: {
      enabled: true,
      monthlyCeilingUsdMicros: 5_000_000,
      scopeCeilingUsdMicros: 1_000_000,
      subjectHourlyLimit: 50,
      subjectDailyLimit: 100,
    },
  });
  const failing = (): AiProvider => {
    const fake = createFakeProvider();
    fake.script(limited(), limited(), limited());
    return fake;
  };

  test("the router and a covered provider hand it on", async () => {
    const router = createModelRouter({
      providers: { one: coveredProvider(failing()) },
      routes: { main: [{ provider: "one", model: "m" }] },
      defaultRoute: "main",
    });
    expect(await failureOf(router.complete({ ...request, model: "main" }))).toMatchObject(limit);
  });

  test("the answer of an assistant and a subagent say it", async () => {
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [assistant]);
    const deps = { provider: failing(), ledger, pricing };
    const context = { principal: "ana" };
    const result = await answer(assistant, deps, { reference: "a", question: "hello", context });
    expect(result).toMatchObject({ ok: false, code: "provider", ...limit });

    const fanned = await runSubagents(
      [{ key: "one", assistant, question: "hello", context }],
      deps,
    );
    expect(fanned.results[0]).toMatchObject({ status: "failed", ...limit });

    const tool = createSubagentTool({
      name: "ask_limited",
      description: "Asks.",
      assistant,
      provider: deps.provider,
      ledger,
      pricing,
    });
    const error = await failureOf(tool.execute({ question: "hello" }, context));
    expect(error).toBeInstanceOf(SubagentError);
    expect(error).toMatchObject(limit);
  });
});
