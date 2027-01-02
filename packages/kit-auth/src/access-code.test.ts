import { afterAll, describe, expect, test } from "bun:test";
import { connect } from "node:net";
import {
  ACCESS_CODE_VALID_DAYS,
  type AccessCodeOptions,
  createAccessCode,
  MAX_WRONG_ACCESS_CODES,
  WRONG_ACCESS_CODE_WINDOW_MS,
} from "./access-code.ts";
import { safeReturnPath } from "./access-code-protocol.ts";
import { AuthDeclarationError } from "./errors.ts";
import { createFailureLimiter } from "./limits.ts";
import { decideQuickSignIn } from "./quick-sign-in.ts";

const ORIGIN = "https://orders.staging.example.com";
const CODE = "pear-7k2m-lamp-4x9q";
const SECRET = "Zq3v9LxT8mWb2NcR6yHd4KfJ7sPa5GuE";

let clock = Date.parse("2027-01-10T12:00:00Z");
const declaration: AccessCodeOptions = {
  code: CODE,
  secret: SECRET,
  origins: [ORIGIN],
  clientIp: { trustedProxyHops: 1 },
  open: {
    paths: ["/health", "/api/health", "/"],
    prefixes: ["/_next/", "/brand/"],
  },
  now: () => new Date(clock),
};
const access = createAccessCode(declaration);

/** Every handler of the application answers this, so a test sees whether anything reached one. */
const INSIDE = "inside";
const inside = () => new Response(INSIDE);
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  routes: {
    ...access.routes,
    ...access.protect({
      "/api/me": inside,
      "/api/items/:id": { GET: inside, POST: inside },
      "/api/erase/:kind/:id": { GET: inside, POST: inside },
      "/api/files/*": inside,
      "/brand/*": inside,
      "/x/:id": inside,
      "/:area/:file": inside,
      "/health": new Response("healthy"),
      "/static": new Response(INSIDE),
      "/file": Bun.file(import.meta.path),
    }),
  },
  fetch: access.protectFetch((request: Request, bunServer: Bun.Server<undefined>) => {
    if (request.headers.get("upgrade") && bunServer.upgrade(request)) return undefined;
    return inside();
  }),
  websocket: { message() {} },
});
const base = `http://127.0.0.1:${server.port}`;
afterAll(() => server.stop(true));

/** The request line and headers exactly as written: `fetch` would tidy the path before sending it. */
function raw(line: string, headers: Record<string, string> = {}): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>();
  const all = { host: `127.0.0.1:${server.port}`, connection: "close", ...headers };
  const socket = connect(server.port as number, "127.0.0.1", () =>
    socket.write(
      `${line} HTTP/1.1\r\n${Object.entries(all)
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join("")}content-length: 0\r\n\r\n`,
    ),
  );
  let reply = "";
  socket.on("data", (chunk) => (reply += chunk));
  socket.on("close", () => resolve(reply));
  return promise;
}
const statusOf = (reply: string) => Number(reply.split(" ")[1]);
const isInside = (reply: string) => reply.split("\r\n\r\n")[1]?.includes(INSIDE) ?? false;

function type(
  code: unknown,
  address: string,
  headers: Record<string, string> = { origin: ORIGIN },
): Promise<Response> {
  return fetch(`${base}${access.path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": address, ...headers },
    body: JSON.stringify({ code }),
  });
}
const errorOf = async (response: Response) =>
  ((await response.json()) as { error?: { code: string; retryAfterSeconds?: number } }).error;
const cookieOf = (response: Response) => response.headers.getSetCookie()[0]?.split(";")[0] ?? "";
const open = (path: string, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { redirect: "manual", headers });
const PAGE = { accept: "text/html,application/xhtml+xml" };

describe("the declaration", () => {
  test("a code, a secret or a list that would leave the door weak or open refuses to start, with the fix", () => {
    const refused: [Partial<AccessCodeOptions>, RegExp][] = [
      [{ code: undefined as never }, /at least 12 characters/],
      [{ code: "  short-one  " }, /at least 12 characters.*openssl/],
      [{ code: "x".repeat(201) }, /at most 200/],
      [{ secret: "short" }, /32/],
      [{ secret: "a".repeat(40) }, /filler/],
      [{ origins: [] }, /origins/],
      [{ clientIp: undefined as never }, /trustedProxyHops/],
      [{ open: { prefixes: ["/brand"] } }, /end with "\/"/],
      [{ open: { prefixes: ["/"] } }, /everything/],
      [{ open: { paths: ["health"] } }, /start with "\/"/],
      [{ open: { paths: ["/a/../health"] } }, /"\/health"/],
      [{ page: "/access-code?x=1" }, /page/],
      [{ path: "access" }, /path/],
    ];
    for (const [change, message] of refused) {
      const declare = () => createAccessCode({ ...declaration, ...change });
      expect(declare, JSON.stringify(change)).toThrow(AuthDeclarationError);
      expect(declare, JSON.stringify(change)).toThrow(message);
    }
  });

  test("a route Bun would serve by itself cannot be left behind the code without one", () => {
    const bundled = { index: "index.html" };
    expect(() => access.protect({ "/app": bundled })).toThrow(/"\/app"/);
    expect(access.protect({ "/brand/app": bundled })["/brand/app"]).toBe(bundled);
  });
});

describe("closed until the code is typed", () => {
  test("a page goes to the code page, with where to come back to, and anything else is refused", async () => {
    for (const path of ["/projects", "/projects?tab=2", "/api/me", "/static", "/file"]) {
      const page = await open(path, PAGE);
      expect([path, page.status, page.headers.get("location")]).toEqual([
        path,
        302,
        `${access.page}?next=${encodeURIComponent(path)}`,
      ]);
      expect(page.headers.get("cache-control")).toBe("no-store");
      const called = await open(path);
      expect([path, called.status, (await errorOf(called))?.code]).toEqual([
        path,
        401,
        "access_code_required",
      ]);
    }
    for (const line of ["POST /projects", "PUT /api/items/1", "DELETE /api/me", "OPTIONS /api/me"])
      expect([line, statusOf(await raw(line, PAGE))]).toEqual([line, 401]);
  });

  test("a socket is not upgraded, and an upgrade is never redirected", async () => {
    const connectWith = (cookie: string) => {
      const { promise, resolve } = Promise.withResolvers<string>();
      // Bun takes headers here; the DOM types of this package do not say so.
      const options = { headers: { cookie } } as unknown as string[];
      const socket = new WebSocket(`${base.replace("http", "ws")}/realtime`, options);
      socket.addEventListener("open", () => {
        resolve("open");
        socket.close();
      });
      socket.addEventListener("close", () => resolve("refused"));
      return promise;
    };
    expect(await connectWith("")).toBe("refused");
    expect(statusOf(await raw("GET /realtime", { ...PAGE, upgrade: "websocket" }))).toBe(401);
    expect(await connectWith(cookieOf(await type(CODE, "198.51.100.9")))).toBe("open");
  });

  test("the code page, its route and what was declared open pass", async () => {
    for (const path of ["/", "/api/health", "/_next/static/%5Bid%5D/page.js", "/brand/logo.png"])
      expect([path, (await open(path)).status]).toEqual([path, 200]);
    expect(await (await open("/health")).text()).toBe("healthy");
    expect((await open(access.page, PAGE)).status).toBe(200);
    expect(statusOf(await raw("HEAD /api/health"))).toBe(200);
    expect(statusOf(await raw("HEAD /api/me"))).toBe(401);
    // An open path taken by a route with parameters is still open, encoded characters included.
    for (const path of ["/_next/%5Bid%5D.js", "/brand/a%20b.png"])
      expect([path, (await open(path)).status]).toEqual([path, 200]);
  });

  test("no way of writing a path reaches what is behind the code", async () => {
    const tricks = [
      // Dot segments, plain and encoded, out of an open prefix.
      "/brand/../api/me",
      "/brand/%2e%2e/api/me",
      "/brand/.%2E/api/me",
      "/brand\\..\\api/me",
      "/brand/..\\api/me",
      // Encoded or doubled slashes, and what another server behind could read as one.
      "/brand/..%2fapi/me",
      "/brand/..%5capi/me",
      "/brand/%252e%252e/api/me",
      "/brand%2f..%2fapi/me",
      "/brand/..;/api/me",
      "/brand//api/me",
      "//brand/logo.png",
      // Case, trailing slash, a sibling of a prefix or of a path.
      "/BRAND/logo.png",
      "/brandx",
      "/brand",
      "/_NEXT/x",
      "/api/health/",
      "/api/healthz",
      "/API/health",
      "/api/%68ealth",
      "/access-code/",
      "/auth/access-code/x",
      // Bun picks the route by the path as sent and tidies `request.url`: the handler must not run as if it were open.
      "/x/..",
      "/x/%2e%2e",
      "/api/erase/../health",
      "/api/erase/%2e%2e/health",
      "/api/items/..",
      "/api/files/a/../../health",
      "/api/files/a/../../../brand/logo.png",
      // A parameter that holds more than it reads as: the handler would get `..\\brand`, not the folder that was checked.
      "/..\\brand/logo.png",
    ];
    for (const path of tricks) {
      const reply = await raw(`GET ${path}`);
      expect([path, statusOf(reply), isInside(reply)]).toEqual([path, 401, false]);
    }
  });

  test("a Host header or a method override changes nothing", async () => {
    for (const host of ["example.com/brand/", "example.com/brand/?", "user@example.com/brand/x"])
      expect([host, statusOf(await raw("GET /api/me", { host }))]).toEqual([host, 401]);
    for (const name of ["x-http-method-override", "x-method-override"]) {
      expect(statusOf(await raw("POST /api/me", { ...PAGE, [name]: "GET" }))).toBe(401);
      expect(statusOf(await raw("GET /api/me", { [name]: "OPTIONS" }))).toBe(401);
    }
  });
});

describe("the return address", () => {
  test("only a path of this same origin is kept", () => {
    for (const path of ["/projects", "/oauth/authorize?a=1&b=%2F", "/a%20b#part"])
      expect(safeReturnPath(path)).toBe(path);
    for (const elsewhere of [
      null,
      undefined,
      "",
      "projects",
      "https://evil.example.com",
      "//evil.example.com",
      "/\\evil.example.com",
      "/..//evil.example.com",
      "/%2e%2e//evil.example.com",
      "/\t/evil.example.com",
      "/a b",
      "javascript:alert(1)",
      `/${"a".repeat(2_000)}`,
      "/access-code",
      "/access-code?next=%2F",
    ])
      expect([elsewhere, safeReturnPath(elsewhere)]).toEqual([elsewhere, "/"]);
  });

  test("the redirect never carries another host", async () => {
    for (const path of ["//evil.example.com/x", "/..//evil.example.com"]) {
      const reply = await raw(`GET ${path}`, PAGE);
      expect(reply.toLowerCase()).toContain(`location: ${access.page}\r\n`);
    }
  });
});

describe("the code", () => {
  test("the right one gives this browser a pass that opens everything", async () => {
    const wrong = await type("pear-7k2m-lamp-4x9z", "198.51.100.1");
    expect([wrong.status, (await errorOf(wrong))?.code]).toEqual([401, "wrong_access_code"]);
    expect(wrong.headers.getSetCookie()).toEqual([]);
    for (const code of ["", "   ", 7, undefined])
      expect((await type(code, "198.51.100.1")).status).toBe(400);

    const right = await type(`  ${CODE}  `, "198.51.100.1");
    expect(right.status).toBe(200);
    expect(right.headers.get("cache-control")).toBe("no-store");
    const [pair, ...attributes] = (right.headers.getSetCookie()[0] ?? "").split("; ");
    expect(pair).toStartWith("__Host-auth_access=");
    expect(pair).not.toContain(CODE);
    expect(attributes.sort()).toEqual(
      [
        "HttpOnly",
        `Max-Age=${ACCESS_CODE_VALID_DAYS * 86_400}`,
        "Path=/",
        "SameSite=Lax",
        "Secure",
      ].sort(),
    );

    const cookie = cookieOf(right);
    for (const path of ["/api/me", "/projects", "/static", "/file", "/api/items/1"])
      expect([path, (await open(path, { cookie })).status]).toEqual([path, 200]);
    // Past the code, its page has nothing left to ask.
    const page = await open(`${access.page}?next=%2Fprojects`, { ...PAGE, cookie });
    expect([page.status, page.headers.get("location")]).toEqual([302, "/projects"]);
    const away = await open(`${access.page}?next=%2F%2Fevil.example.com`, { cookie });
    expect(away.headers.get("location")).toBe("/");
  });

  test("a pass that was changed, made with another code or secret, or ran out, is no pass", async () => {
    const cookie = cookieOf(await type(CODE, "198.51.100.2"));
    const passes = (value: string, door = access) =>
      door.isUnlocked(new Request(`${ORIGIN}/`, { headers: { cookie: value } }));
    expect(passes(cookie)).toBe(true);
    const [name = "", value = ""] = cookie.split("=");
    const [until = "", signature = ""] = value.split(".");
    for (const forged of [
      "",
      `${name}=`,
      `${name}=${until}`,
      `${name}=${Number(until) + 60}.${signature}`,
      `${cookie}0`,
      `${cookie}.x`,
      cookie.slice(0, -1),
      `auth_access=${value}`,
    ])
      expect([forged, passes(forged)]).toEqual([forged, false]);
    for (const change of [{ code: "another-code-of-twelve" }, { secret: `${SECRET}x` }])
      expect(passes(cookie, createAccessCode({ ...declaration, ...change }))).toBe(false);

    const typedAt = clock;
    clock = typedAt + ACCESS_CODE_VALID_DAYS * 86_400_000 - 1_000;
    expect(passes(cookie)).toBe(true);
    clock += 2_000;
    expect(passes(cookie)).toBe(false);
    expect((await open("/api/me", { cookie })).status).toBe(401);
    clock = typedAt;
  });

  test("on this machine over http the cookie goes without Secure and without the prefix", async () => {
    const local = createAccessCode({
      ...declaration,
      origins: ["http://localhost:3000"],
      cookiePrefix: "orders",
    });
    const reply = await local.routes[local.path]!.POST(
      new Request(`http://localhost:3000${local.path}`, {
        method: "POST",
        headers: { origin: "http://localhost:3000" },
        body: JSON.stringify({ code: CODE }),
      }),
      { requestIP: () => ({ address: "127.0.0.1" }) },
    );
    const cookie = reply.headers.getSetCookie()[0] ?? "";
    expect(cookie).toStartWith("orders_access=");
    expect(cookie).not.toContain("Secure");
    expect(cookie).toContain("HttpOnly");
  });

  test("it is only checked for a request of the application itself", async () => {
    for (const headers of [
      {},
      { origin: "https://evil.example.com" },
      { origin: ORIGIN, "sec-fetch-site": "cross-site" },
    ] as Record<string, string>[]) {
      const reply = await type(CODE, "198.51.100.3", headers);
      expect([reply.status, (await errorOf(reply))?.code]).toEqual([403, "origin_not_allowed"]);
      expect(reply.headers.getSetCookie()).toEqual([]);
    }
  });

  test("a network that keeps typing wrong codes waits, and while it waits is not told whether one is right", async () => {
    const address = "203.0.113.10";
    for (let attempt = 1; attempt < MAX_WRONG_ACCESS_CODES; attempt += 1)
      expect((await type(`wrong-number-${attempt}`, address)).status).toBe(401);
    const last = await type("wrong-number-last", address);
    expect(last.status).toBe(429);
    const seconds = WRONG_ACCESS_CODE_WINDOW_MS / 1_000;
    expect(await errorOf(last)).toMatchObject({ code: "rate_limited", retryAfterSeconds: seconds });
    expect(last.headers.get("retry-after")).toBe(String(seconds));

    const held = await type(CODE, address);
    const other = await type("wrong-again-and-again", address);
    expect([held.status, held.headers.getSetCookie()]).toEqual([429, []]);
    expect(await held.text()).toBe(await other.text());

    // Another network counts on its own; a made-up start of the proxy list does not make a new one.
    expect((await type(CODE, "203.0.113.11")).status).toBe(200);
    expect((await type(CODE, `198.51.100.99, ${address}`)).status).toBe(429);

    clock += 5 * 60_000;
    expect((await errorOf(await type(CODE, address)))?.retryAfterSeconds).toBe(seconds - 300);
    clock += WRONG_ACCESS_CODE_WINDOW_MS;
    expect((await type(CODE, address)).status).toBe(200);
  });

  test("an IPv6 /64 is one network, and guesses sent at once count like guesses in a row", async () => {
    const replies = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        type(`wrong-at-once-${index}`, `2001:db8:1:2::${index + 1}`),
      ),
    );
    const statuses = replies.map((reply) => reply.status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(MAX_WRONG_ACCESS_CODES - 1);
    expect((await type(CODE, "2001:db8:1:2:ffff:ffff:ffff:ffff")).status).toBe(429);
    expect((await type(CODE, "2001:db8:1:3::1")).status).toBe(200);
  });

  test("the count of wrong codes never grows past its cap", () => {
    const limiter = createFailureLimiter({
      max: 2,
      windowMs: 1_000,
      maxKeys: 3,
      now: () => clock,
    });
    for (let index = 0; index < 100; index += 1) limiter.fail(`network-${index}`);
    expect(limiter.size).toBe(3);
  });
});

test("the quick sign-in of a test host takes it as its access gate", async () => {
  const place = {
    publicUrl: ORIGIN,
    isDevelopment: false,
    requestedHost: "orders.staging.example.com",
    accessGate: access.isUnlocked,
  };
  expect(decideQuickSignIn(place).mode).toBe("test-host");
  const cookie = cookieOf(await type(CODE, "198.51.100.4"));
  expect(await place.accessGate(new Request(ORIGIN))).toBe(false);
  expect(await place.accessGate(new Request(ORIGIN, { headers: { cookie } }))).toBe(true);
});
