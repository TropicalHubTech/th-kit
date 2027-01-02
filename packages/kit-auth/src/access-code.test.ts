import { afterAll, describe, expect, test } from "bun:test";
import { connect } from "node:net";
import {
  ACCESS_CODE_VALID_DAYS,
  type AccessCodeOptions,
  createAccessCode,
  MAX_WRONG_ACCESS_CODES,
  MAX_WRONG_ACCESS_CODES_PER_HOST,
  MAX_WRONG_ACCESS_CODES_PER_SITE,
  WRONG_ACCESS_CODE_HOST_WINDOW_MS,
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
    prefixes: ["/_next/static/", "/brand/"],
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
      "/gone": Bun.file(`${import.meta.path}.missing`),
      "/gone-response": new Response(Bun.file(`${import.meta.path}.missing`)),
      // Bun skips an entry that is `undefined`; its types do not admit one.
      ...({ "/skipped": undefined } as object),
      "/self": function (this: Bun.Server<undefined>) {
        return new Response(typeof this?.requestIP);
      },
    }),
    // Handlers that guard themselves, and the wrapper of `fetch` used where it does not belong.
    "/checked/:kind/:id": (request: Request) => access.requirePass(request) ?? inside(),
    "/checked-all/*": (request: Request) => access.requirePass(request) ?? inside(),
    "/checked-copy/*": (request: Request) => access.requirePass(new Request(request)) ?? inside(),
    "/fetch-as-route/*": access.protectFetch(inside),
    ...access.protect({}),
  },
  fetch: access.protectFetch(function (
    this: Bun.Server<undefined>,
    request: Request,
    bunServer: Bun.Server<undefined>,
  ) {
    if (request.headers.get("upgrade") && bunServer.upgrade(request)) return undefined;
    return new URL(request.url).pathname === "/_next/static/self"
      ? new Response(typeof this?.requestIP)
      : inside();
  }),
  websocket: { message() {} },
  // As an application reports what a handler threw.
  error: () => new Response("failed", { status: 500 }),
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
      [{ page: "/" }, /page cannot be "\/"/],
      [{ code: "aaaaaaaaaaaa" }, /filler/],
      [{ code: "abababababab" }, /filler/],
      [{ code: "aaaaaabbbbbb" }, /filler/],
      [{ path: "access" }, /path/],
    ];
    for (const [change, message] of refused) {
      const declare = () => createAccessCode({ ...declaration, ...change });
      expect(declare, JSON.stringify(change)).toThrow(AuthDeclarationError);
      expect(declare, JSON.stringify(change)).toThrow(message);
    }
  });

  test("a random code of the minimum length is not taken for filler", () => {
    for (const code of ["406815927340", "9f3a0c7e1b5d", "kq7Zr2mXp9Lw"])
      expect(() => createAccessCode({ ...declaration, code })).not.toThrow();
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
    for (const path of ["/_next/static/%5Bid%5D.js", "/brand/a%20b.png"])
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
      "/_NEXT/static/x",
      // What serves other files or the data of pages is not under the static folder.
      "/_next/image?url=%2Fapi%2Fme",
      "/_next/data/build/projects.json",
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

  test("a handler that guards itself asks for the pass, whatever the path reads as", async () => {
    const tricks = [
      "/checked/user/42",
      "/checked/..\\brand/x",
      "/checked/%2e%2e/health",
      "/checked-all/x",
      "/checked-all/../brand/x",
      "/checked-copy/../brand/x",
      "/fetch-as-route/../brand/x",
    ];
    for (const path of tricks) {
      const reply = await raw(`GET ${path}`);
      expect([path, statusOf(reply), isInside(reply)]).toEqual([path, 401, false]);
    }
    const cookie = cookieOf(await type(CODE, "198.51.100.20"));
    expect((await open("/checked/user/42", { cookie })).status).toBe(200);
  });

  test("the code page is open to read it and the code route to send it, and to nothing else", async () => {
    // `close` as well, or the refused socket stays open until the server gives up on it.
    const upgrade = { upgrade: "websocket", connection: "upgrade, close" };
    for (const path of [access.page, access.path])
      expect([path, statusOf(await raw(`GET ${path}`, upgrade))]).toEqual([path, 401]);
    for (const line of [
      `POST ${access.page}`,
      `PUT ${access.page}`,
      `DELETE ${access.page}`,
      `GET ${access.path}`,
      `PUT ${access.path}`,
    ])
      expect([line, statusOf(await raw(line, { "next-action": "abc" }))]).toEqual([line, 401]);
  });

  test("the handlers keep their `this`, a missing file is not an error and an absent route is skipped", async () => {
    const cookie = cookieOf(await type(CODE, "198.51.100.21"));
    expect(await (await open("/self", { cookie })).text()).toBe("function");
    expect(await (await open("/_next/static/self")).text()).toBe("function");
    for (const path of ["/gone", "/gone-response"])
      expect([path, (await open(path, { cookie })).status]).toEqual([path, 404]);
    expect(await (await open("/skipped", { cookie })).text()).toBe(INSIDE);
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

    // Two clocks a little apart still agree; one signed while the clock was far ahead is not good for longer than it should.
    const typedAt = clock;
    clock = typedAt - 60_000;
    expect(passes(cookie)).toBe(true);
    clock = typedAt - 10 * 60_000;
    expect(passes(cookie)).toBe(false);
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

  /** A door of its own, asked without a server, so that thousands of guesses cost nothing. */
  function guesser() {
    const door = createAccessCode(declaration);
    return async (code: string, address: string) => {
      const request = new Request(`${ORIGIN}${door.path}`, {
        method: "POST",
        headers: { origin: ORIGIN, "x-forwarded-for": address },
        body: JSON.stringify({ code }),
      });
      return (await door.routes[door.path]!.POST(request, { requestIP: () => null })).status;
    };
  }
  /** One address in the `/48` number `site` and its `/64` number `network`. */
  const ipv6 = (site: number, network: number) =>
    `2001:db8:${site.toString(16)}:${network.toString(16)}::1`;

  test("a /48 that rotates its /64s waits too, and does not hold back the others", async () => {
    const guess = guesser();
    let checked = 0;
    for (let network = 0; network < 500; network += 1)
      if ((await guess("wrong-guess-of-a-site", ipv6(1, network))) === 401) checked += 1;
    expect(checked).toBe(MAX_WRONG_ACCESS_CODES_PER_SITE - 1);
    expect(await guess(CODE, ipv6(1, 900))).toBe(429);
    expect(await guess(CODE, ipv6(2, 0))).toBe(200);
  });

  test("many sites together are slowed, nobody is kept out for long, and a network that waits is not forgotten", async () => {
    const guess = guesser();
    const typedAt = clock;
    const blocked = "203.0.113.1";
    for (let attempt = 0; attempt < MAX_WRONG_ACCESS_CODES; attempt += 1)
      await guess("wrong-guess-first", blocked);
    let checked = MAX_WRONG_ACCESS_CODES;
    for (let site = 0; site < 500; site += 1)
      if ((await guess("wrong-guess-of-many", ipv6(site + 10, 0))) === 401) checked += 1;
    expect(checked).toBeLessThanOrEqual(MAX_WRONG_ACCESS_CODES_PER_HOST);
    expect(await guess(CODE, "203.0.113.2")).toBe(429);
    clock += WRONG_ACCESS_CODE_HOST_WINDOW_MS + 1;
    expect(await guess(CODE, "203.0.113.2")).toBe(200);
    expect(await guess(CODE, blocked)).toBe(429);
    clock = typedAt;
  });

  test("only what failed inside the window is kept in memory", () => {
    const limiter = createFailureLimiter({ max: 2, windowMs: 1_000, now: () => clock });
    for (let index = 0; index < 100; index += 1) limiter.fail(`network-${index}`);
    expect(limiter.size).toBe(100);
    clock += 1_001;
    limiter.fail("network-later");
    expect(limiter.size).toBe(1);
    clock -= 1_001;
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
