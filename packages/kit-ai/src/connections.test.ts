import { describe, expect, test } from "bun:test";
import {
  coveredProvider,
  createAuthRouter,
  createDeviceAuth,
  createSubscriptionProvider,
  type DeviceAuthOptions,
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

describe("a device sign-in with a dialect of its own", () => {
  const answer = (status: number, body: unknown): Response =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  const deviceAuth = (
    send: (url: string, init: RequestInit) => Response,
    options: Partial<DeviceAuthOptions> = {},
  ) =>
    createDeviceAuth({
      authorizationUrl: "https://id.test/device/code",
      tokenUrl: "https://id.test/device/token",
      clientId: "cli",
      now: () => 1_000,
      fetch: (async (url: string, init: RequestInit) => send(url, init)) as unknown as typeof fetch,
      ...options,
    });
  const device = { device_code: "d1", user_code: "ABCD", verification_uri: "/device" };

  test("sends JSON with its own headers and keeps the fields it was told to keep", async () => {
    const sent: { headers: Record<string, string>; body: unknown }[] = [];
    let isFirstToken = true;
    const auth = deviceAuth(
      (url, init) => {
        sent.push({
          headers: init.headers as Record<string, string>,
          body: JSON.parse(String(init.body)),
        });
        if (url.endsWith("/device/code")) return answer(200, device);
        const first = isFirstToken;
        isFirstToken = false;
        return answer(
          200,
          first
            ? { access_token: "a1", refresh_token: "r1", expires_in: 10, org_id: "org-1" }
            : { access_token: "a2" },
        );
      },
      {
        body: "json",
        headers: { "User-Agent": "app/1.0" },
        authorizationFields: { supports_org_scope: true },
        credentialFields: ["org_id", "plan"],
      },
    );
    await auth.start();
    expect(sent[0]?.body).toEqual({ client_id: "cli", supports_org_scope: true });
    const polled = await auth.poll("d1");
    if (polled.status !== "authorized") throw new Error("expected authorized");
    expect(polled.credential.extra).toEqual({ org_id: "org-1" });
    const refreshed = await auth.refresh("r1", polled.credential);
    expect(refreshed).toMatchObject({ accessToken: "a2", extra: { org_id: "org-1" } });
    expect(sent.map(({ headers }) => [headers["User-Agent"], headers["Content-Type"]])).toEqual(
      Array(3).fill(["app/1.0", "application/json"]),
    );
  });

  test("the extra fields reach the provider and survive a refresh that omits them", async () => {
    const given: unknown[] = [];
    const saved: unknown[] = [];
    const provider = createSubscriptionProvider({
      credential: {
        accessToken: "a1",
        refreshToken: "r1",
        expiresAt: 0,
        extra: { org_id: "org-1" },
      },
      refresh: async () => ({ accessToken: "a2", refreshToken: null, expiresAt: null }),
      save: async ({ extra }) => void saved.push(extra),
      providerFor: (token, extra) => {
        given.push([token, extra]);
        return {
          defaultModel: "m",
          complete: async () => ({ content: "{}", model: "m", inputTokens: 1, outputTokens: 1 }),
        };
      },
    });
    await provider.complete(request);
    expect(given).toEqual([
      ["a1", { org_id: "org-1" }],
      ["a2", { org_id: "org-1" }],
    ]);
    expect(saved).toEqual([{ org_id: "org-1" }]);
  });

  test("a server that is busy or down keeps the sign-in waiting, whatever the body", async () => {
    for (const status of [408, 429, 500, 502, 503])
      expect(await deviceAuth(() => answer(status, "<html>")).poll("d1")).toEqual({
        status: "pending",
      });
  });

  test("a poll told to slow down says so also on a 429", async () => {
    const auth = deviceAuth(() => answer(429, { error: "slow_down", interval: 9 }));
    expect(await auth.poll("d1")).toEqual({ status: "slow_down", intervalMs: 9000 });
  });

  test("a final refusal of a poll is `refused`", async () => {
    for (const [status, body] of [
      [400, { error: "invalid_grant" }],
      [404, { error: "not_found" }],
      [422, {}],
      [200, { error: "invalid_client" }],
    ] as const)
      await expect(deviceAuth(() => answer(status, body)).poll("d1")).rejects.toMatchObject({
        code: "refused",
      });
  });

  test("a refresh that cannot be done is `unavailable` or `refused`, so that another one answers", async () => {
    const late = () => {
      throw new DOMException("late", "TimeoutError");
    };
    for (const send of [
      late,
      () => answer(200, "<html>secret-token</html>"),
      () => answer(503, "<html>"),
      () => answer(200, {}),
    ]) {
      const error = await deviceAuth(send)
        .refresh("r1")
        .catch((thrown: AiProviderError) => thrown);
      expect(error).toMatchObject({ code: "unavailable" });
      expect(Bun.inspect(error)).not.toContain("secret-token");
    }
    await expect(deviceAuth(() => answer(401, "<html>")).refresh("r1")).rejects.toMatchObject({
      code: "refused",
    });
  });

  test("an address to approve at is only taken over http or https", async () => {
    for (const address of ["javascript:alert(1)", "data:text/html,x", "http://[broken"])
      await expect(
        deviceAuth(() => answer(200, { ...device, verification_uri: address })).start(),
      ).rejects.toMatchObject({ code: "invalid_response" });
  });
});
