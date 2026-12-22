import { afterEach, describe, expect, test } from "bun:test";
import { defineAuth } from "./auth.ts";
import { AuthDeclarationError } from "./errors.ts";
import { createAuthRoutes } from "./http.ts";
import { createFakeDelivery, createMemoryAccounts, createMemoryAuthStore } from "./memory.ts";
import {
  createQuickSignInRoutes,
  decideQuickSignIn,
  isFromThisMachine,
  type QuickSignInEntry,
  type QuickSignInPlace,
} from "./quick-sign-in.ts";

const LOCAL: QuickSignInPlace = {
  publicUrl: "http://localhost:3000",
  isDevelopment: true,
};
const TEST_HOST: QuickSignInPlace = {
  publicUrl: "https://orders.staging.example.com",
  isDevelopment: false,
  requestedHost: "orders.staging.example.com",
  accessGate: (request) => request.headers.get("cookie") === "pass=typed",
};

describe("where the quick sign-in exists", () => {
  test("only on this machine for a developer, or on a test host that asked for it by name", () => {
    expect(decideQuickSignIn(LOCAL).mode).toBe("this-machine");
    expect(decideQuickSignIn(TEST_HOST).mode).toBe("test-host");
    expect(
      decideQuickSignIn({
        ...TEST_HOST,
        publicUrl: "https://try-orders.example.com",
        requestedHost: "try-orders.example.com",
        testHosts: ["try-orders.example.com"],
      }).mode,
    ).toBe("test-host");
  });

  test("everything else is off: production, an address nobody declared, the real app on somebody's machine", () => {
    const { requestedHost: _, ...unasked } = TEST_HOST;
    for (const place of [
      unasked,
      { ...unasked, requestedHost: "  " },
      { ...LOCAL, isDevelopment: false },
      { ...LOCAL, publicUrl: undefined },
      { ...LOCAL, publicUrl: "not an address" },
      { ...LOCAL, publicUrl: "https://orders.example.com" },
      { ...LOCAL, publicUrl: "http://localhost.example.com" },
    ])
      expect(decideQuickSignIn(place)).toEqual({ mode: "off", warning: null });
  });

  test("a request that does not fit refuses to start instead of being ignored", () => {
    const refused: Partial<QuickSignInPlace>[] = [
      // A test variable copied into production, with and without its value corrected.
      { publicUrl: "https://orders.example.com" },
      { publicUrl: "https://orders.example.com", requestedHost: "orders.example.com" },
      { requestedHost: "on" },
      { publicUrl: undefined },
      { publicUrl: "http://orders.staging.example.com" },
      // The label is a whole piece between dots, and never part of the domain somebody registers.
      {
        publicUrl: "https://orders-staging.example.com",
        requestedHost: "orders-staging.example.com",
      },
      { publicUrl: "https://orders.dev", requestedHost: "orders.dev" },
      { publicUrl: "https://orders.dev.", requestedHost: "orders.dev." },
      { publicUrl: "https://orders.dev.br", requestedHost: "orders.dev.br" },
      // Invented data still needs a door in front of it.
      { accessGate: undefined },
    ];
    for (const change of refused)
      expect(() => decideQuickSignIn({ ...TEST_HOST, ...change }), JSON.stringify(change)).toThrow(
        AuthDeclarationError,
      );
  });
});

const servers: { stop(force: boolean): Promise<void> }[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});

function serve(
  place: QuickSignInPlace,
  options: { record?: () => Promise<void>; basePath?: string } = {},
) {
  const directory = createMemoryAccounts();
  const active = directory.add("active@example.test");
  const inactive = directory.add("inactive@example.test", { active: false });
  const auth = defineAuth({
    secret: "quick-sign-in-test-secret-quick-sign-in",
    store: createMemoryAuthStore(),
    accounts: directory.accounts,
    methods: { code: true },
    deliverCode: createFakeDelivery().deliver,
    allowFakes: true,
  });
  const origin = new URL(place.publicUrl as string).origin;
  const http = createAuthRoutes(auth, {
    origins: [origin],
    clientIp: { trustedProxyHops: 0 },
    ...(options.basePath ? { basePath: options.basePath } : {}),
  });
  const entries: QuickSignInEntry[] = [];
  const opened: string[] = [];
  const openSession: typeof auth.openSession = async (account) => {
    const issued = await auth.openSession(account);
    opened.push(issued.token);
    return issued;
  };
  const quick = createQuickSignInRoutes({ openSession, signOut: auth.signOut }, http, {
    place,
    people: async () => [
      { id: active.id, name: "Active person", email: active.email, role: "Admin" },
    ],
    findAccount: directory.accounts.findById,
    record: options.record ?? ((entry) => void entries.push(entry)),
  });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    routes: { ...http.routes, ...quick.routes },
    fetch: () => new Response("not found", { status: 404 }),
  });
  servers.push(server);
  const url = `http://127.0.0.1:${server.port}${options.basePath ?? "/auth"}/quick-sign-in`;
  return {
    active,
    inactive,
    auth,
    entries,
    opened,
    list: (headers: Record<string, string> = {}) =>
      fetch(url, { headers: { host: hostOf(place), ...headers } }),
    enter: (accountId: unknown, headers: Record<string, string> = {}) =>
      fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: hostOf(place),
          origin,
          ...headers,
        },
        body: JSON.stringify({ accountId }),
      }),
  };
}

const hostOf = (place: QuickSignInPlace) => new URL(place.publicUrl as string).host;
const tokenOf = (response: Response) =>
  /auth_session=([^;]+)/.exec(response.headers.getSetCookie().join("\n"))?.[1] ?? null;

describe("signing in as somebody", () => {
  test("lists the people, opens the session of the normal sign-in and records how it was made", async () => {
    const app = serve(LOCAL);
    expect(await (await app.list()).json()).toEqual({
      people: [
        { id: app.active.id, name: "Active person", email: "active@example.test", role: "Admin" },
      ],
    });
    const entered = await app.enter(app.active.id);
    expect(entered.status).toBe(200);
    expect((await app.auth.authenticate(tokenOf(entered)))?.account.id).toBe(app.active.id);
    expect(app.entries).toMatchObject([{ accountId: app.active.id, method: "quick" }]);
  });

  test("an account that is not active, or does not exist, gets no session and no record", async () => {
    const app = serve(LOCAL);
    for (const id of [app.inactive.id, "nobody", "", null, { id: app.active.id }]) {
      const refused = await app.enter(id);
      expect(refused.ok).toBe(false);
      expect(refused.headers.getSetCookie()).toEqual([]);
    }
    expect(app.entries).toEqual([]);
  });

  test("an entry that cannot be recorded does not sign anybody in", async () => {
    const app = serve(LOCAL, { record: () => Promise.reject(new Error("the log is down")) });
    const refused = await app.enter(app.active.id);
    expect(refused.status).toBe(500);
    expect(refused.headers.getSetCookie()).toEqual([]);
    expect(app.opened).toHaveLength(1);
    expect(await app.auth.authenticate(app.opened[0] as string)).toBeNull();
  });

  test("on this machine, who comes through a tunnel or a proxy does not find it", async () => {
    const app = serve(LOCAL);
    const strangers: Record<string, string>[] = [
      { "x-forwarded-for": "203.0.113.7" },
      { "x-forwarded-for": "127.0.0.1, 203.0.113.7" },
      { "x-forwarded-host": "orders.example.com" },
      { host: "orders.example.com" },
      // A page of somebody else's whose name was pointed at this machine, saying it is local.
      { host: "orders.example.com:3000", "x-forwarded-host": "localhost:3000" },
      // A proxy that says nothing of the visitor puts the address of the server it passes to.
      { host: "localhost:3001" },
      { host: "127.0.0.1:3001" },
      { "x-tunnel-event-id": "evt_1" },
      { "cf-connecting-ip": "203.0.113.7" },
      { via: "1.1 tunnel" },
      { forwarded: "for=203.0.113.7" },
    ];
    for (const headers of strangers) {
      expect((await app.list(headers)).status, JSON.stringify(headers)).toBe(404);
      expect((await app.enter(app.active.id, headers)).status, JSON.stringify(headers)).toBe(404);
    }
    // What a web server on this same machine adds when it passes the request on.
    const passedOn = {
      host: "127.0.0.1:3001",
      "x-forwarded-for": "::1",
      "x-forwarded-host": "127.0.0.1:3000",
    };
    expect((await app.list(passedOn)).status).toBe(200);
  });

  test("on a test host every request goes through the access gate, the address of the route included", async () => {
    const app = serve(TEST_HOST);
    expect((await app.list()).status).toBe(404);
    const refused = await app.enter(app.active.id);
    expect(refused.status).toBe(404);
    expect(refused.headers.getSetCookie()).toEqual([]);
    const pass = { cookie: "pass=typed" };
    expect((await app.list(pass)).status).toBe(200);
    expect((await app.enter(app.active.id, pass)).status).toBe(200);
    expect(app.entries).toMatchObject([{ mode: "test-host" }]);
  });

  test("the routes are mounted where the others are", async () => {
    const app = serve(LOCAL, { basePath: "/api/auth" });
    expect((await app.list()).status).toBe(200);
  });

  test("a connection from another machine is a stranger even when it says it is localhost", () => {
    const request = new Request("http://localhost:3000/", { headers: { host: "localhost:3000" } });
    const from = (address: string | null) =>
      isFromThisMachine(request, { requestIP: () => (address ? { address } : null) }, [
        "http://localhost:3000",
      ]);
    expect(["127.0.0.1", "::1", "::ffff:127.0.0.1"].map(from)).toEqual([true, true, true]);
    expect(["192.168.0.10", "::ffff:10.0.0.4", null].map(from)).toEqual([false, false, false]);
  });

  test("another page cannot sign the browser in", async () => {
    const app = serve(LOCAL);
    const refused = await app.enter(app.active.id, { origin: "https://elsewhere.example" });
    expect(refused.status).toBe(403);
    expect(refused.headers.getSetCookie()).toEqual([]);
  });

  test("where it is off there is no route at all", async () => {
    const app = serve({ ...LOCAL, isDevelopment: false });
    expect((await app.list()).status).toBe(404);
    expect((await app.enter(app.active.id)).status).toBe(404);
  });
});
