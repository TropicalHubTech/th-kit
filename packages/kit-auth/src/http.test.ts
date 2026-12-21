import { afterEach, describe, expect, test } from "bun:test";
import { createAuthClient, type FetchLike } from "./auth-client.ts";
import { defineAuth } from "./auth.ts";
import type { AuthDeclaration } from "./declaration.ts";
import { AuthError } from "./errors.ts";
import { type AuthRoutes, type AuthRoutesOptions, createAuthRoutes } from "./http.ts";
import {
  createFakeDelivery,
  createFakeHasher,
  createMemoryAccounts,
  createMemoryAuthStore,
} from "./memory.ts";
import type { AuthStore } from "./types.ts";

const APP = "https://app.example.test";
const EMAIL = "owner@example.test";

const servers: { stop(force: boolean): Promise<void> }[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

function serve(
  options: Partial<AuthRoutesOptions> = {},
  declaration: Partial<AuthDeclaration> = {},
  ownRoutes: (
    http: AuthRoutes,
    auth: ReturnType<typeof defineAuth>,
  ) => AuthRoutes["routes"] = () => ({}),
) {
  const directory = createMemoryAccounts();
  const account = directory.add(EMAIL);
  const delivery = createFakeDelivery();
  const hasher = createFakeHasher();
  const auth = defineAuth({
    secret: "route-test-secret-route-test-secret",
    store: createMemoryAuthStore(),
    accounts: directory.accounts,
    methods: { code: true, password: { storage: directory.passwords, hasher } },
    deliverCode: delivery.deliver,
    allowFakes: true,
    ...declaration,
  });
  const errors: unknown[] = [];
  const http = createAuthRoutes(auth, {
    origins: [APP],
    clientIp: { trustedProxyHops: 0 },
    onError: (error) => errors.push(error),
    ...options,
  });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    routes: { ...http.routes, ...ownRoutes(http, auth) },
    fetch: () => new Response("not found", { status: 404 }),
  });
  servers.push(server);
  const url = (path: string) => `http://127.0.0.1:${server.port}/auth${path}`;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(url(path), {
      method: "POST",
      headers: { origin: APP, "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { auth, http, delivery, directory, account, errors, url, post };
}

const cookiesOf = (response: Response): string[] => response.headers.getSetCookie();
const pairOf = (response: Response): string => cookiesOf(response)[0]?.split(";")[0] ?? "";

async function signIn(app: ReturnType<typeof serve>) {
  const asked = await app.post("/code", { email: EMAIL });
  await app.auth.settled();
  const verified = await app.post(
    "/code/verify",
    { email: EMAIL, code: app.delivery.codeFor(EMAIL) },
    { cookie: pairOf(asked) },
  );
  return { asked, verified, session: pairOf(verified) };
}

describe("auth routes", () => {
  test("cookies are host-bound, HttpOnly, Secure and SameSite=Lax, and look the same with or without an account", async () => {
    const app = serve();
    const { asked, verified } = await signIn(app);
    expect(verified.status).toBe(200);
    for (const [cookie, name] of [
      [cookiesOf(asked)[0] ?? "", "auth_browser"],
      [cookiesOf(verified)[0] ?? "", "auth_session"],
      [cookiesOf(verified)[1] ?? "", "auth_known"],
    ] as const) {
      expect(cookie).toStartWith(`__Host-${name}=`);
      for (const attribute of ["Path=/", "HttpOnly", "Secure", "SameSite=Lax"])
        expect(cookie.split("; ")).toContain(attribute);
      expect(cookie).not.toContain("Domain");
    }
    const unknown = await app.post("/code", { email: "nobody@example.test" });
    const shape = (response: Response) =>
      cookiesOf(response).map((cookie) => cookie.replace(/=[\w-]{43};/, "=<token>;"));
    expect(shape(unknown)).toEqual(shape(asked));
    expect(await unknown.json()).toEqual(await asked.clone().json());
  });

  test("only http://localhost may go without Secure, and another http origin is refused at boot", async () => {
    const local = serve({ origins: ["http://localhost:5173"] });
    const asked = await local.post("/code", { email: EMAIL }, { origin: "http://localhost:5173" });
    expect(cookiesOf(asked)[0]).toStartWith("auth_browser=");
    expect(() => serve({ origins: ["http://app.example.test"] })).toThrow("is not https");
    expect(() => serve({ origins: ["https://app.example.test/"] })).toThrow("is not an origin");
    expect(() => serve({ origins: [] })).toThrow("origins is empty");
    expect(() => serve({ clientIp: {} as { trustedProxyHops: number } })).toThrow(
      "trustedProxyHops",
    );
  });

  test("a state change from another origin, or with none, is refused and changes nothing", async () => {
    const app = serve();
    const { session } = await signIn(app);
    const sent = app.delivery.sent.length;
    for (const origin of ["https://evil.example.test", "null", ""]) {
      const headers: Record<string, string> = { cookie: session, origin };
      for (const path of ["/code", "/sign-out", "/sign-out-all"]) {
        const response = await app.post(path, { email: EMAIL }, headers);
        expect(response.status).toBe(403);
      }
    }
    await app.auth.settled();
    expect(app.delivery.sent).toHaveLength(sent);
    expect((await fetch(app.url("/session"), { headers: { cookie: session } })).status).toBe(200);
    expect(app.http.isAllowedOrigin(new Request(APP, { headers: { origin: APP } }))).toBe(true);
  });

  test("Fetch Metadata says cross-site or none: a state change is refused even from an allowed Origin; same-site and same-origin go on to the exact Origin list", async () => {
    const app = serve();
    const { session } = await signIn(app);
    for (const site of ["cross-site", "none"]) {
      const refused = await app.post(
        "/sign-out-all",
        {},
        { cookie: session, origin: APP, "sec-fetch-site": site },
      );
      expect(refused.status).toBe(403);
      const request = new Request(APP, { headers: { origin: APP, "sec-fetch-site": site } });
      expect(app.http.isAllowedOrigin(request)).toBe(false);
    }
    expect((await fetch(app.url("/session"), { headers: { cookie: session } })).status).toBe(200);
    for (const site of ["same-origin", "same-site"]) {
      const allowed = new Request(APP, { headers: { origin: APP, "sec-fetch-site": site } });
      expect(app.http.isAllowedOrigin(allowed)).toBe(true);
      // A sibling host shares the site but is not on the list.
      const sibling = new Request(APP, {
        headers: { origin: "https://test.app.example.test", "sec-fetch-site": site },
      });
      expect(app.http.isAllowedOrigin(sibling)).toBe(false);
    }
    // Without the header, the Origin decides as before.
    expect(app.http.isAllowedOrigin(new Request(APP, { headers: { origin: APP } }))).toBe(true);
    expect(app.http.isAllowedOrigin(new Request(APP))).toBe(false);
  });

  test("with no trusted proxy the forwarded header is ignored; with one, only its last entry counts", async () => {
    const limits = { codeRequests: { maxPerNetwork: 1 } };
    const direct = serve({}, { limits });
    const ask = (app: ReturnType<typeof serve>, forwarded: string, email: string) =>
      app.post("/code", { email }, { "x-forwarded-for": forwarded });
    expect((await ask(direct, "198.51.100.1", "a@example.test")).status).toBe(200);
    expect((await ask(direct, "198.51.100.2", "b@example.test")).status).toBe(429);

    const proxied = serve({ clientIp: { trustedProxyHops: 1 } }, { limits });
    expect((await ask(proxied, "198.51.100.1", "a@example.test")).status).toBe(200);
    // What the visitor wrote before the proxy's own entry changes nothing.
    expect((await ask(proxied, "203.0.113.9, 198.51.100.1", "b@example.test")).status).toBe(429);
    expect((await ask(proxied, "198.51.100.1:4411", "c@example.test")).status).toBe(429);
    expect((await ask(proxied, "198.51.100.2", "d@example.test")).status).toBe(200);
  });

  test("the routes hand a signed-in browser its proof and take it back, past sign-out", async () => {
    const small = { maxPerEmailFromNetwork: 2, maxPerEmailForRepeats: 2, maxPerEmail: 3 };
    const app = serve({}, { limits: { codeRequests: small, passwordAttempts: small } });
    const { verified, session } = await signIn(app);
    const known = cookiesOf(verified)[1]?.split(";")[0] ?? "";
    const signedOut = await app.post("/sign-out", {}, { cookie: `${session}; ${known}` });
    expect(cookiesOf(signedOut).join()).not.toContain("auth_known");
    for (let sender = 0; sender < 4; sender++) {
      const ip = `198.51.100.${sender}`;
      await app.auth.requestCode({ email: EMAIL, ip, browserToken: null }).catch(() => {});
      const wrong = { email: EMAIL, password: "a wrong password", ip };
      await app.auth.signInWithPassword(wrong).catch(() => {});
    }
    const password = { email: EMAIL, password: "a wrong password" };
    expect((await app.post("/code", { email: EMAIL })).status).toBe(429);
    expect((await app.post("/code", { email: EMAIL }, { cookie: known })).status).toBe(200);
    expect((await app.post("/password", password)).status).toBe(429);
    expect((await app.post("/password", password, { cookie: known })).status).toBe(401);
  });

  test("a refusal carries its code and wait, and a failure inside never says anything technical", async () => {
    const limited = serve({}, { limits: { codeRequests: { maxPerEmailFromNetwork: 1 } } });
    await limited.post("/code", { email: EMAIL });
    const refused = await limited.post("/code", { email: EMAIL });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("900");
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("rate_limited");

    const store = createMemoryAuthStore();
    const broken = serve(
      {},
      {
        store: {
          ...store,
          takeAttempt: async () => {
            throw new Error('relation "kit_auth_attempts" does not exist');
          },
        } satisfies AuthStore,
      },
    );
    const failed = await broken.post("/code", { email: EMAIL });
    expect(failed.status).toBe(500);
    const text = await failed.text();
    expect(text).not.toContain("kit_auth_attempts");
    expect(JSON.parse(text).error.code).toBe("unavailable");
    expect(broken.errors).toHaveLength(1);
  });

  test("a body that is not a small JSON object is refused", async () => {
    const app = serve();
    for (const body of ["nope", "[1]", JSON.stringify({ email: "x".repeat(20_000) })]) {
      const response = await app.post("/code", body);
      expect(response.status).toBe(400);
    }
  });

  test("a way of signing in that is off has no routes", async () => {
    const app = serve({}, { methods: { code: true } });
    for (const path of ["/password", "/password/set", "/password/reset/code", "/password/reset"])
      expect((await app.post(path, {})).status).toBe(404);
    const onlyPassword = serve(
      {},
      {
        methods: {
          password: { storage: createMemoryAccounts().passwords, hasher: createFakeHasher() },
        },
      },
    );
    expect((await onlyPassword.post("/code", { email: EMAIL })).status).toBe(404);
  });

  test("the redeeming routes hand a signed-in browser its proof, past the budget strangers spent", async () => {
    const app = serve({}, { limits: { failedGuesses: { codes: 3 } } });
    const known = cookiesOf((await signIn(app)).verified)
      .find((cookie) => cookie.startsWith("__Host-auth_known="))
      ?.split(";")[0] as string;
    for (let time = 0; time < 3; time++) {
      const ip = `203.0.113.${time + 1}`;
      const request = { email: EMAIL, ip, browserToken: null };
      const { browserToken } = await app.auth.requestCode(request);
      await app.auth.settled();
      const code = app.delivery.codeFor(EMAIL) === "00000000" ? "11111111" : "00000000";
      for (let attempt = 0; attempt < 2; attempt++)
        await app.auth.verifyCode({ email: EMAIL, code, browserToken, ip }).catch(() => {});
    }
    // A mistyped first try, then the right code: the second try is the one the budget judges.
    const redeem = async (ask: string, redeemAt: string, extra: object, cookie: string) => {
      const asked = await app.post(ask, { email: EMAIL }, { cookie });
      await app.auth.settled();
      const mistyped = app.delivery.codeFor(EMAIL) === "00000000" ? "11111111" : "00000000";
      const headers = { cookie: `${pairOf(asked)}; ${cookie}` };
      await app.post(redeemAt, { email: EMAIL, code: mistyped, ...extra }, headers);
      return app.post(
        redeemAt,
        { email: EMAIL, code: app.delivery.codeFor(EMAIL), ...extra },
        headers,
      );
    };
    const newPassword = { newPassword: "a long first password" };
    expect((await redeem("/code", "/code/verify", {}, "")).status).toBe(401);
    expect((await redeem("/code", "/code/verify", {}, known)).status).toBe(200);
    expect(
      (await redeem("/password/reset/code", "/password/reset", newPassword, known)).status,
    ).toBe(200);
  });

  test("with signInRoutes off, a session takes the application's own route and second step", async () => {
    const app = serve({ signInRoutes: false }, {}, (http, auth) => ({
      "/auth/two-step": http.route(async (visit) => {
        const body = await visit.readBody();
        const account = await auth.verifyPassword({
          email: body.email as string,
          password: body.password as string,
          ip: visit.ip,
          knownBrowser: visit.knownBrowser,
        });
        if (body.secondStep !== "passed") throw new AuthError("invalid_code");
        return http.signedIn(await auth.openSession(account));
      }),
    }));
    const password = "a long first password";
    await app.directory.passwords.save(app.account.id, await createFakeHasher().hash(password));
    // None of the routes that would skip the second step is there.
    for (const path of ["/code/verify", "/password", "/password/reset"])
      expect((await app.post(path, {})).status).toBe(404);
    expect((await app.post("/password/reset/code", { email: EMAIL })).status).toBe(200);

    const credentials = { email: EMAIL, password, secondStep: "passed" };
    const skipped = await app.post("/two-step", { ...credentials, secondStep: "no" });
    expect(skipped.status).toBe(401);
    expect(cookiesOf(skipped)).toEqual([]);
    const elsewhere = { origin: "https://evil.example.test" };
    expect((await app.post("/two-step", credentials, elsewhere)).status).toBe(403);
    const entered = await app.post("/two-step", credentials);
    const session = await fetch(app.url("/session"), { headers: { cookie: pairOf(entered) } });
    expect(session.status).toBe(200);
  });

  test("the browser client and the routes speak the same protocol, from code to signed out", async () => {
    const app = serve();
    const jar = new Map<string, string>();
    const browser: FetchLike = async (path, init) => {
      const response = await fetch(app.url(path), {
        ...init,
        headers: {
          ...(init?.headers as Record<string, string>),
          origin: APP,
          cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
        },
      });
      for (const cookie of cookiesOf(response)) {
        const [name = "", value = ""] = (cookie.split(";")[0] ?? "").split("=");
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      return response;
    };
    const client = createAuthClient({ baseUrl: "", fetch: browser });
    const status = () => client.getSnapshot().state.status;

    expect(await client.methods()).toEqual({ code: true, password: true });
    expect(await client.load()).toEqual({ ok: true });
    expect(status()).toBe("signed-out");
    await client.requestCode(EMAIL);
    await app.auth.settled();
    expect(status()).toBe("code-sent");
    expect((await client.verifyCode({ email: EMAIL, code: "1" })).ok).toBe(false);
    expect(status()).toBe("code-sent");
    await client.verifyCode({ email: EMAIL, code: app.delivery.codeFor(EMAIL) });
    expect(status()).toBe("signed-in");
    // A first password needs a fresh code: the session alone is refused, the code from the e-mail sets it.
    expect(await client.setPassword({ newPassword: "a long first password" })).toMatchObject({
      ok: false,
      error: { code: "code_required" },
    });
    await client.requestPasswordReset(EMAIL);
    await app.auth.settled();
    await client.resetPassword({
      email: EMAIL,
      code: app.delivery.codeFor(EMAIL, "password-reset"),
      newPassword: "a long first password",
    });
    expect(status()).toBe("signed-in");
    await client.setPassword({
      currentPassword: "a long first password",
      newPassword: "a long changed password",
    });
    await client.signOutEverywhere();
    expect(status()).toBe("signed-out");
    await client.signInWithPassword({ email: EMAIL, password: "a long changed password" });
    expect(status()).toBe("signed-in");
    await client.signOut();
    await client.requestPasswordReset(EMAIL);
    await app.auth.settled();
    await client.resetPassword({
      email: EMAIL,
      code: app.delivery.codeFor(EMAIL, "password-reset"),
      newPassword: "another long password",
    });
    expect(status()).toBe("signed-in");
  });
});
