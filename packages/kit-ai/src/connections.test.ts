import { describe, expect, test } from "bun:test";
import {
  coveredProvider,
  createAuthRouter,
  createDeviceAuth,
  createSubscriptionProvider,
} from "./connections.ts";
import { createPricing } from "./pricing.ts";
import { AiProviderError, type AiProvider, type CompletionRequest } from "./types.ts";

const request: CompletionRequest = {
  model: "fast",
  system: "rules",
  messages: [{ role: "user", content: "hi" }],
  schemaName: "answer",
  schema: { type: "object" },
  maxOutputTokens: 100,
  temperature: 0,
};

const price = createPricing({
  prices: {
    apiModel: {
      inputUsdMicrosPerMillionTokens: 2_000_000,
      outputUsdMicrosPerMillionTokens: 4_000_000,
    },
  },
});

const answering = (
  asked: string[],
  name: string,
  options: { cost?: number; fail?: AiProviderError } = {},
): AiProvider => ({
  defaultModel: "model",
  async complete({ model }) {
    asked.push(`${name}:${model}`);
    if (options.fail) throw options.fail;
    return {
      content: '{"ok":true}',
      model,
      inputTokens: 100,
      outputTokens: 50,
      ...(options.cost === undefined ? {} : { costMicros: options.cost }),
    };
  },
});

describe("auth router", () => {
  test("the chosen subscription answers with zero cost and the API price is kept for the API", async () => {
    const asked: string[] = [];
    const router = createAuthRouter<"fast" | "strong">({
      connections: {
        api: answering(asked, "api"),
        subscription: answering(asked, "sub", { cost: 999 }),
      },
      routes: {
        fast: { auth: "subscription", model: "small" },
        strong: { auth: "api", model: "apiModel" },
      },
      defaultRoute: "fast",
      pricing: price,
    });
    const covered = await router.complete({ ...request, model: "fast" });
    expect(asked).toEqual(["sub:small"]);
    expect(covered.costMicros).toBe(0);
    const paid = await router.complete({ ...request, model: "strong" });
    expect(asked).toEqual(["sub:small", "api:apiModel"]);
    expect(paid.costMicros).toBe(400);
  });

  test("without the chosen connection the other answers, and a failure of the chosen one only falls when asked", async () => {
    const asked: string[] = [];
    const onlyApi = createAuthRouter({
      connections: { api: answering(asked, "api") },
      routes: { fast: { auth: "subscription", model: "m" } },
      defaultRoute: "fast",
      pricing: price,
    });
    await onlyApi.complete(request);
    expect(asked).toEqual(["api:m"]);

    const failing = createAuthRouter({
      connections: {
        api: answering(asked, "api"),
        subscription: answering(asked, "sub", {
          fail: new AiProviderError("refused", "out"),
        }),
      },
      routes: { fast: { auth: "subscription", model: "m" } },
      defaultRoute: "fast",
    });
    await expect(failing.complete(request)).rejects.toThrow("out");
    expect(asked).toEqual(["api:m", "sub:m"]);

    const falling = createAuthRouter({
      connections: {
        api: answering(asked, "api"),
        subscription: answering(asked, "sub", {
          fail: new AiProviderError("refused", "out"),
        }),
      },
      routes: { fast: { auth: "subscription", model: "m" } },
      defaultRoute: "fast",
      fallbackToOther: true,
    });
    await falling.complete(request);
    expect(asked.at(-2)).toBe("sub:m");
    expect(asked.at(-1)).toBe("api:m");
  });

  test("a route with no connection is not built", () => {
    expect(() =>
      createAuthRouter({
        connections: {},
        routes: { fast: { auth: "api", model: "m" } },
        defaultRoute: "fast",
      }),
    ).toThrow("no connection is set");
  });
});

test("coveredProvider keeps the tokens and the model and zeroes the cost", async () => {
  const covered = coveredProvider({
    defaultModel: "m",
    complete: async () => ({
      content: "{}",
      model: "m",
      inputTokens: 10,
      outputTokens: 5,
      costMicros: 123,
    }),
  });
  expect(await covered.complete(request)).toEqual({
    content: "{}",
    model: "m",
    inputTokens: 10,
    outputTokens: 5,
    costMicros: 0,
  });
});

describe("device auth and a subscription provider", () => {
  const answer = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  test("runs the device sign-in, reads the pending and slow_down states and refreshes the credential", async () => {
    const calls: { url: string; body: string }[] = [];
    let poll: unknown[] = [
      { error: "authorization_pending" },
      { error: "slow_down", interval: 8 },
      { access_token: "a1", refresh_token: "r1", expires_in: 3600 },
    ];
    const auth = createDeviceAuth({
      authorizationUrl: "https://id.test/device/code",
      tokenUrl: "https://id.test/device/token",
      clientId: "cli",
      authorizationFields: { supports_org_scope: "true" },
      now: () => 1_000,
      fetch: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: String(init.body) });
        if (url.endsWith("/device/code"))
          return answer(200, {
            device_code: "d1",
            user_code: "ABCD",
            verification_uri: "/device",
            verification_uri_complete: "/device?user_code=ABCD",
            expires_in: 600,
            interval: 5,
          });
        const next = poll.shift();
        const status =
          (next as { error?: string }).error === "authorization_pending" ||
          (next as { error?: string }).error === "slow_down"
            ? 400
            : 200;
        return answer(status, next);
      }) as unknown as typeof fetch,
    });
    const started = await auth.start();
    expect(started).toMatchObject({
      deviceCode: "d1",
      userCode: "ABCD",
      verificationUrl: "https://id.test/device?user_code=ABCD",
      intervalMs: 5000,
      expiresAt: 601_000,
    });
    expect(calls[0]?.body).toContain("supports_org_scope=true");
    expect(await auth.poll("d1")).toEqual({ status: "pending" });
    expect(await auth.poll("d1")).toEqual({ status: "slow_down", intervalMs: 8000 });
    expect(await auth.poll("d1")).toEqual({
      status: "authorized",
      credential: { accessToken: "a1", refreshToken: "r1", expiresAt: 3_601_000 },
    });
    poll = [{ access_token: "a2", expires_in: 10 }];
    expect(await auth.refresh("r1")).toEqual({
      accessToken: "a2",
      refreshToken: "r1",
      expiresAt: 11_000,
    });
    expect(calls.at(-1)?.body).toContain("grant_type=refresh_token");
  });

  test("the subscription refreshes before expiring and after a refusal, saves it and is covered", async () => {
    const asked: string[] = [];
    const saved: string[] = [];
    let refreshes = 0;
    let failOnce = true;
    let clock = 1_000;
    const provider = createSubscriptionProvider({
      credential: { accessToken: "old", refreshToken: "r1", expiresAt: 200_000 },
      now: () => clock,
      refresh: async () => {
        refreshes += 1;
        return { accessToken: `new${refreshes}`, refreshToken: "r2", expiresAt: clock + 100_000 };
      },
      save: async (credential) => {
        saved.push(credential.accessToken);
      },
      providerFor: (token) => ({
        defaultModel: "m",
        async complete({ model }) {
          if (token === "old" && failOnce) {
            failOnce = false;
            throw new AiProviderError("refused", "expired");
          }
          asked.push(`${token}:${model}`);
          return {
            content: "{}",
            model,
            inputTokens: 1,
            outputTokens: 1,
            costMicros: 50,
          };
        },
      }),
    });
    const first = await provider.complete(request);
    expect(refreshes).toBe(1);
    expect(saved).toEqual(["new1"]);
    expect(asked).toEqual(["new1:fast"]);
    expect(first.costMicros).toBe(0);
    clock = 200_000;
    const second = await provider.complete(request);
    expect(refreshes).toBe(2);
    expect(saved).toEqual(["new1", "new2"]);
    expect(asked).toEqual(["new1:fast", "new2:fast"]);
    expect(second.costMicros).toBe(0);
  });
});
