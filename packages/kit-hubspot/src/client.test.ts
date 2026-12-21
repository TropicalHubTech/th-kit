import { describe, expect, test } from "bun:test";
import { createHubspot, type HubspotOptions } from "./client.ts";
import { HubspotDeclarationError, HubspotError, type HubspotErrorKind } from "./errors.ts";
import { createFakeHubspot } from "./fake.ts";
import { missingScopesOf } from "./index.ts";

const NOW = Date.parse("2026-10-01T00:00:00Z");

function setup(options: Parameters<typeof createFakeHubspot>[0] = {}) {
  const waits: number[] = [];
  const warnings: string[] = [];
  const fake = createFakeHubspot({
    env: {},
    now: () => NOW,
    logger: { warn: (message) => void warnings.push(message) },
    sleep: async (ms) => void waits.push(ms),
    ...options,
  });
  return { fake, waits, warnings };
}

async function failureOf(promise: Promise<unknown>): Promise<HubspotError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HubspotError) return error;
    throw error;
  }
  throw new Error("expected a HubspotError");
}

const contact = { properties: { email: "someone@example.com" } };

/** A client whose every call gets the same answer. */
function answering(response: () => Response, options: Partial<HubspotOptions> = {}) {
  const sent: { url: string; init: RequestInit }[] = [];
  const hubspot = createHubspot({
    token: "t",
    now: () => NOW,
    sleep: async () => {},
    fetch: async (url, init) => {
      sent.push({ url, init });
      return response();
    },
    ...options,
  });
  return { hubspot, sent };
}

describe("retries", () => {
  test("a 429 repeats a write after Retry-After, and the write happens once", async () => {
    const { fake, waits } = setup();
    fake.failNext({ status: 429, headers: { "retry-after": "2" } });
    await fake.create("contacts", contact);
    expect(waits).toEqual([2_000]);
    expect(fake.calls).toHaveLength(2);
  });

  test("a 429 without Retry-After waits the interval header, or the window of the endpoint", async () => {
    const { fake, waits } = setup();
    fake.failNext({
      status: 429,
      headers: { "x-hubspot-ratelimit-interval-milliseconds": "4000" },
    });
    fake.failNext({ status: 429 });
    await fake.create("contacts", contact);
    fake.failNext({ status: 429 });
    await fake.search("contacts");
    expect(waits).toEqual([4_000, 10_000, 1_000]);
  });

  test("the daily policy and a wait longer than the limit end the call instead of sleeping", async () => {
    const { fake, waits } = setup();
    fake.failNext({ status: 429, policyName: "DAILY" });
    const daily = await failureOf(fake.get("contacts", "1"));
    expect([daily.kind, daily.policyName, daily.retryAfterMs]).toEqual([
      "rate_limited",
      "DAILY",
      null,
    ]);
    fake.failNext({ status: 429, headers: { "retry-after": "600" } });
    const long = await failureOf(fake.get("contacts", "1"));
    expect([long.kind, long.retryAfterMs]).toEqual(["rate_limited", 600_000]);
    expect(waits).toEqual([]);
    expect(fake.calls).toHaveLength(2);
  });

  test("a write without a verdict is unknown_outcome and is never repeated", async () => {
    const lost = [
      { network: true, applied: true } as const,
      { status: 502, applied: true },
      { status: 500 },
      { status: 408 },
    ];
    for (const failure of lost) {
      const { fake } = setup();
      fake.failNext(failure);
      const error = await failureOf(fake.create("contacts", contact));
      expect([error.kind, error.retryable]).toEqual(["unknown_outcome", false]);
      expect(fake.calls).toHaveLength(1);
    }
  });

  test("a read is repeated after a network or server failure, up to the attempts", async () => {
    const { fake } = setup({ maxAttempts: 3 });
    const id = fake.seed("contacts", { email: "someone@example.com" });
    fake.failNext({ network: true });
    fake.failNext({ status: 503 });
    expect((await fake.get("contacts", id)).id).toBe(id);
    fake.failNext({ status: 503 }, 3);
    const error = await failureOf(fake.search("contacts"));
    expect([error.kind, error.retryable]).toEqual(["unavailable", true]);
    expect(fake.calls).toHaveLength(6);
  });

  test("a POST through request is a write unless it is declared a read", async () => {
    const { fake } = setup();
    const search = {
      method: "POST",
      path: "/crm/objects/2026-09/contacts/search",
      body: {},
    } as const;
    fake.failNext({ status: 503 });
    expect((await failureOf(fake.request(search))).kind).toBe("unknown_outcome");
    fake.failNext({ status: 503 });
    await fake.request({ ...search, read: true });
    expect(fake.calls).toHaveLength(3);
  });

  test("a batch upsert that reports an unnamed error is unknown_outcome", async () => {
    const answer = (category: string) =>
      answering(() => Response.json({ results: [], errors: [{ category }] }, { status: 207 }));
    const input = { idProperty: "email", id: "someone@example.com", properties: {} };
    const unnamed = await failureOf(answer("INTERNAL_ERROR").hubspot.upsert("contacts", input));
    const named = await failureOf(answer("VALIDATION_ERROR").hubspot.upsert("contacts", input));
    expect([unnamed.kind, named.kind]).toEqual(["unknown_outcome", "validation"]);
  });
});

test("a missing record answered with an HTML page is still not_found", async () => {
  const page = () => new Response("<html><body>Not found</body></html>", { status: 404 });
  const { hubspot } = answering(page);
  expect((await failureOf(hubspot.get("contacts", "1"))).kind).toBe("not_found");
});

describe("secrets and personal data", () => {
  test("the token is read at every call and sent only in the header, never followed elsewhere", async () => {
    let current = "first";
    const { hubspot, sent } = answering(() => Response.json({ results: [] }), {
      token: () => current,
    });
    await hubspot.search("contacts");
    current = "second";
    await hubspot.search("contacts");
    expect(sent.map(({ init }) => new Headers(init.headers).get("authorization"))).toEqual([
      "Bearer first",
      "Bearer second",
    ]);
    expect(sent.every(({ url, init }) => !url.includes("first") && init.redirect === "error")).toBe(
      true,
    );
    current = "  ";
    expect((await failureOf(hubspot.search("contacts"))).kind).toBe("auth");
    expect(sent).toHaveLength(2);
  });

  test("the token never goes over plain http to another host", () => {
    expect(() => createHubspot({ token: "t", baseUrl: "http://api.example.com" })).toThrow(
      HubspotDeclarationError,
    );
    const now = () => NOW;
    expect(() => createHubspot({ token: "t", baseUrl: "http://127.0.0.1:1", now })).not.toThrow();
    expect(() => createHubspot({ token: "" })).toThrow(HubspotDeclarationError);
  });

  test("an id or a path cannot reach another endpoint or host", async () => {
    const { fake } = setup();
    for (const id of ["", ".", ".."])
      expect((await failureOf(fake.archive("contacts", id))).kind).toBe("validation");
    expect((await failureOf(fake.get("contacts/x", "1"))).kind).toBe("validation");
    for (const path of ["//other.example.com/x", "https://other.example.com/x"])
      expect((await failureOf(fake.request({ method: "GET", path }))).kind).toBe("validation");
    expect(fake.calls).toEqual([]);
  });

  test("an error keeps property names and scopes and drops HubSpot's message", async () => {
    const rejected = answering(() =>
      Response.json(
        {
          category: "VALIDATION_ERROR",
          correlationId: "abc-123",
          message:
            'Property values were not valid: [{"name":"phone_number","message":"private@example.com is invalid"}]',
        },
        { status: 400 },
      ),
    );
    const invalid = await failureOf(rejected.hubspot.create("contacts", contact));
    expect([invalid.kind, invalid.details, invalid.correlationId]).toEqual([
      "validation",
      ["phone_number"],
      "abc-123",
    ]);
    expect(JSON.stringify([invalid, invalid.message])).not.toContain("private@example.com");
    const forbidden = answering(() =>
      Response.json(
        { errors: [{ context: { requiredGranularScopes: ["crm.objects.contacts.write"] } }] },
        { status: 403 },
      ),
    );
    const scoped = await failureOf(forbidden.hubspot.create("contacts", contact));
    expect([scoped.kind, scoped.details]).toEqual(["auth", ["crm.objects.contacts.write"]]);
  });
});

test("an error keeps only the name and code of what failed, never the URL, the body or the token", async () => {
  const leak = "jane@example.com";
  const failure = Object.assign(new TypeError(`cannot reach /contacts/${leak}`), {
    path: `https://api.hubapi.com/crm/objects/2026-09/contacts/${leak}`,
    code: "ECONNREFUSED",
  });
  const broken = createHubspot({
    token: "t",
    now: () => NOW,
    maxAttempts: 1,
    fetch: async () => {
      throw failure;
    },
  });
  const vault = createHubspot({
    token: () => {
      throw new Error(`vault refused ${leak}`);
    },
    now: () => NOW,
  });
  const errors = [
    await failureOf(broken.get("contacts", leak, { idProperty: "email" })),
    await failureOf(broken.update("contacts", leak, {}, { idProperty: "email" })),
    await failureOf(vault.get("contacts", "1")),
  ];
  for (const error of errors) expect(Bun.inspect(error)).not.toContain(leak);
  expect(errors[0]!.cause).toEqual({ name: "TypeError", code: "ECONNREFUSED" });
});

test("a token or a body that cannot be sent is refused before anything leaves", async () => {
  const { hubspot, sent } = answering(() => Response.json({}), { token: "abc\u0001def" });
  expect((await failureOf(hubspot.get("contacts", "1"))).kind).toBe("auth");
  const other = answering(() => Response.json({}));
  const body = { total: 1n };
  const request = { method: "POST", path: "/crm/objects/2026-09/contacts", body } as const;
  expect((await failureOf(other.hubspot.request(request))).kind).toBe("validation");
  expect([...sent, ...other.sent]).toEqual([]);
});

describe("legacy paths", () => {
  test("are refused before sending, naming the end date and the replacement but no id", async () => {
    const { fake } = setup();
    const error = await failureOf(
      fake.request({ method: "GET", path: "/crm/v3/objects/contacts/private@example.com" }),
    );
    expect(error.kind).toBe("unsupported");
    expect(error.message).toContain("September 2027");
    expect(error.message).toContain("/crm/objects/2026-09/contacts/{}");
    expect(error.message).not.toContain("private@example.com");
    expect(fake.calls).toEqual([]);
  });

  test("never repeat a caller's segment, refused or allowed, with operations under the path", async () => {
    const { fake, warnings } = setup();
    // A path with no replacement and other operations under it.
    const request = { method: "GET", path: "/webhooks/v3/jane@example.com/subscriptions" } as const;
    const refused = await failureOf(fake.request(request));
    await fake
      .request({ ...request, allowLegacy: { reason: "no replacement yet" } })
      .catch(() => {});
    expect(warnings).toHaveLength(1);
    expect([refused.message, ...warnings].join()).not.toMatch(/jane|%40/);
  });

  test("are refused when the version comes further along the path", async () => {
    const { fake } = setup();
    const error = await failureOf(
      fake.request({ method: "GET", path: "/crm/extensions/calling/v3/connection-statuses" }),
    );
    expect(error.kind).toBe("unsupported");
    expect(fake.calls).toEqual([]);
  });

  test("are refused when a dot segment would fold into one", async () => {
    const { fake } = setup();
    const error = await failureOf(
      fake.request({ method: "GET", path: "/crm/objects/../v3/objects/contacts" }),
    );
    expect(error.kind).toBe("unsupported");
    expect(fake.calls).toEqual([]);
  });

  test("the opt-out needs a reason, is refused where a replacement exists, and warns once", async () => {
    const { hubspot, sent } = answering(() => Response.json({}), { logger: { warn } });
    const warnings: string[] = [];
    function warn(message: string) {
      warnings.push(message);
    }
    const form = { method: "GET", path: "/marketing/v3/forms" } as const;
    expect((await failureOf(hubspot.request(form))).message).toContain("no date-based replacement");
    const blank = await failureOf(hubspot.request({ ...form, allowLegacy: { reason: " " } }));
    expect(blank.kind).toBe("unsupported");
    const identical = await failureOf(
      hubspot.request({
        method: "GET",
        path: "/crm/v3/owners",
        allowLegacy: { reason: "not yet" },
      }),
    );
    expect(identical.message).toContain("/crm/owners/2026-09");
    expect(sent).toHaveLength(0);
    await hubspot.request({ ...form, allowLegacy: { reason: "no replacement yet" } });
    await hubspot.request({ ...form, allowLegacy: { reason: "no replacement yet" } });
    expect(sent).toHaveLength(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("no replacement yet");
  });

  test("the pinned version warns once, only in its last six months", async () => {
    const warnings: string[] = [];
    const logger = { warn: (message: string) => void warnings.push(message) };
    const empty = () => Response.json({ results: [] });
    answering(empty, { logger, now: () => Date.parse("2027-08-31T00:00:00Z") });
    expect(warnings).toEqual([]);
    const { hubspot } = answering(empty, {
      logger,
      now: () => Date.parse("2027-09-01T00:00:00Z"),
    });
    await hubspot.search("contacts");
    await hubspot.request({ method: "GET", path: "/crm/objects/2026-09/contacts" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("2026-09");
  });
});

describe("limits", () => {
  test("a search HubSpot would reject is refused before sending", async () => {
    const { fake } = setup();
    const filter = { propertyName: "email", operator: "HAS_PROPERTY" } as const;
    const six = { filters: Array.from({ length: 6 }, () => filter) };
    const refused = [
      { filterGroups: Array.from({ length: 6 }, () => ({ filters: [filter] })) },
      { filterGroups: [{ filters: Array.from({ length: 7 }, () => filter) }] },
      { filterGroups: [six, six, six, { filters: [filter] }] },
      { limit: 201 },
      { after: "10000" },
      { query: "x".repeat(3_000) },
    ];
    for (const query of refused)
      expect((await failureOf(fake.search("contacts", query))).kind).toBe("validation");
    expect(fake.calls).toEqual([]);
  });

  test("batchGet sends at most 100 ids per request", async () => {
    const { fake } = setup();
    const ids = Array.from({ length: 205 }, (_, index) =>
      fake.seed("companies", { name: `${index}` }),
    );
    const result = await fake.batchGet("companies", ids);
    expect(result.records).toHaveLength(205);
    expect(fake.calls.map((call) => (call.body as { inputs: unknown[] }).inputs.length)).toEqual([
      100, 100, 5,
    ]);
  });

  test("a repeated page cursor stops the listing", async () => {
    let pages = 0;
    // Stops answering after a while, so a missing guard fails the test instead of looping.
    const page = () =>
      ++pages > 10
        ? Response.json({}, { status: 400 })
        : Response.json({ results: [], paging: { next: { after: "10" } } });
    const { hubspot, sent } = answering(page);
    const read = async () => {
      for await (const _record of hubspot.searchAll("contacts")) continue;
    };
    expect((await failureOf(read())).kind).toBe("unavailable");
    const listed = hubspot.associations.list({ type: "contacts", id: "1" }, "companies");
    expect((await failureOf(listed)).kind).toBe("unavailable");
    expect(sent).toHaveLength(4);
  });
});

test("a listing that never ends is cut at a page limit", async () => {
  let pages = 0;
  const { hubspot, sent } = answering(() =>
    ++pages > 2_000
      ? Response.json({}, { status: 400 })
      : Response.json({ results: [], paging: { next: { after: `page-${pages}` } } }),
  );
  const listed = hubspot.associations.list({ type: "contacts", id: "1" }, "companies");
  expect((await failureOf(listed)).kind).toBe("validation");
  expect(sent).toHaveLength(1_000);
  expect((await failureOf(listed)).message).toContain("pages");
});

test("the fake refuses to exist in a published environment", () => {
  expect(() => createFakeHubspot({ env: { NODE_ENV: "production" } })).toThrow(
    HubspotDeclarationError,
  );
  expect(() => createFakeHubspot({ env: {}, isDeployed: true })).toThrow(HubspotDeclarationError);
});

describe("the scopes a 403 lacks", () => {
  const scoped = (context: unknown) => ({ errors: [{ context }] });

  test("come from missingScopes, then requiredGranularScopes, then requiredScopes, one error at a time", () => {
    expect(
      missingScopesOf(
        scoped({
          missingScopes: ["a.read"],
          requiredGranularScopes: ["b.read"],
          requiredScopes: ["c"],
        }),
      ),
    ).toEqual(["a.read"]);
    expect(
      missingScopesOf(scoped({ requiredGranularScopes: ["b.read"], requiredScopes: ["c"] })),
    ).toEqual(["b.read"]);
    expect(missingScopesOf(scoped({ requiredScopes: ["c"] }))).toEqual(["c"]);
    expect(
      missingScopesOf({
        errors: [
          { context: { requiredScopes: ["c"] } },
          { context: { missingScopes: ["a.read"] } },
        ],
      }),
    ).toEqual(["c", "a.read"]);
  });

  test("are listed once each, in the order HubSpot gave them", () => {
    expect(
      missingScopesOf({
        errors: [
          { context: { missingScopes: ["b", "a", "b"] } },
          { context: { requiredScopes: ["a", "c"] } },
        ],
      }),
    ).toEqual(["b", "a", "c"]);
  });

  test("keep strings of a safe shape only, and an odd body gives an empty list without throwing", () => {
    expect(
      missingScopesOf(scoped({ missingScopes: ["ok.scope", 7, "has space", "", null, {}] })),
    ).toEqual(["ok.scope"]);
    for (const body of [
      undefined,
      null,
      "text",
      42,
      [],
      {},
      { errors: "none" },
      {
        errors: [
          null,
          7,
          "x",
          [],
          {},
          { context: null },
          { context: "x" },
          { context: { missingScopes: "a" } },
        ],
      },
    ])
      expect(missingScopesOf(body)).toEqual([]);
  });

  test("a 403 carries them in missingScopes, and details stays as it was", async () => {
    const forbidden = answering(() =>
      Response.json(
        {
          errors: [
            { context: { missingScopes: ["crm.objects.contacts.write"], propertyName: "email" } },
          ],
        },
        { status: 403 },
      ),
    );
    const error = await failureOf(forbidden.hubspot.create("contacts", contact));
    expect([error.kind, error.missingScopes, error.details]).toEqual([
      "auth",
      ["crm.objects.contacts.write"],
      ["email"],
    ]);
    const unauthorized = answering(() =>
      Response.json({ errors: [{ context: { missingScopes: ["x.y"] } }] }, { status: 401 }),
    );
    expect(
      (await failureOf(unauthorized.hubspot.create("contacts", contact))).missingScopes,
    ).toEqual([]);
  });
});

describe("rateWindowMs", () => {
  test("is the wait of a 429 without headers, on any path, and the headers still come first", async () => {
    const { fake, waits } = setup({ rateWindowMs: 2_500 });
    fake.failNext({ status: 429 });
    await fake.create("contacts", contact);
    fake.failNext({ status: 429 });
    await fake.search("contacts");
    fake.failNext({ status: 429, headers: { "retry-after": "2" } });
    await fake.search("contacts");
    fake.failNext({
      status: 429,
      headers: { "x-hubspot-ratelimit-interval-milliseconds": "4000" },
    });
    await fake.search("contacts");
    expect(waits).toEqual([2_500, 2_500, 2_000, 4_000]);
  });

  test("is cut to maxRetryWaitMs like any other wait", async () => {
    const { fake, waits } = setup({ rateWindowMs: 60_000, shouldCapRetryWait: true });
    fake.failNext({ status: 429 });
    await fake.search("contacts");
    expect(waits).toEqual([30_000]);
  });

  test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, "1000" as unknown as number])(
    "%p is refused when the client is created",
    (value) => {
      expect(() => createHubspot({ token: "t", rateWindowMs: value })).toThrow(
        HubspotDeclarationError,
      );
    },
  );
});

describe("what a failed status becomes", () => {
  const conflict = JSON.stringify({ category: "CONFLICT" });
  /** A read ends at the first failure with `shouldRetryReads: false`; a write ends there by itself. */
  const readOf = (status: number, body = "") =>
    failureOf(
      answering(() => new Response(body, { status }), { shouldRetryReads: false }).hubspot.get(
        "contacts",
        "1",
      ),
    );
  const writeOf = (status: number, body = "") =>
    failureOf(answering(() => new Response(body, { status })).hubspot.create("contacts", contact));

  test.each([
    [
      401,
      "auth",
      "hubspot get contacts: auth (HTTP 401): the token was rejected: check that the service key is the current one of this account",
    ],
    [
      403,
      "auth",
      "hubspot get contacts: auth (HTTP 403): the token may not do this: add the missing scope to the service key",
    ],
    [
      404,
      "not_found",
      "hubspot get contacts: not_found (HTTP 404): no record with that id (or idProperty value) in this account",
    ],
    [408, "unavailable", "hubspot get contacts: unavailable (HTTP 408): HubSpot did not answer"],
    [409, "unavailable", "hubspot get contacts: unavailable (HTTP 409): HubSpot did not answer"],
    [500, "unavailable", "hubspot get contacts: unavailable (HTTP 500): HubSpot did not answer"],
    [503, "unavailable", "hubspot get contacts: unavailable (HTTP 503): HubSpot did not answer"],
  ])(
    "a read that gets a %p fails as %s with its status and hint",
    async (status, kind, message) => {
      const error = await readOf(status);
      expect([error.kind, error.status, error.message]).toEqual([kind, status, message]);
    },
  );

  test.each<[number, HubspotErrorKind]>([
    [401, "auth"],
    [403, "auth"],
    [404, "not_found"],
    [408, "unknown_outcome"],
    [409, "unknown_outcome"],
    [500, "unknown_outcome"],
    [503, "unknown_outcome"],
  ])(
    "a write that gets a %p fails as %s, with the status, and is sent once",
    async (status, kind) => {
      const sent = answering(() => new Response("", { status }));
      const error = await failureOf(sent.hubspot.create("contacts", contact));
      expect([error.kind, error.status, sent.sent.length]).toEqual([kind, status, 1]);
    },
  );

  test("a 409 that names its category is a decision of HubSpot, not a lost answer", async () => {
    for (const error of [await readOf(409, conflict), await writeOf(409, conflict)]) {
      expect([error.kind, error.status, error.category]).toEqual(["validation", 409, "CONFLICT"]);
      expect(error.message).toEndWith(
        "validation (HTTP 409, CONFLICT): a record with that unique value already exists: use upsert or update",
      );
    }
  });
});

describe("records with more associations than one answer holds", () => {
  /** Answers `reply` with what it returns for each request, by path and body. */
  function portal(reply: (path: string, query: URLSearchParams, body: unknown) => unknown) {
    const sent: string[] = [];
    const hubspot = createHubspot({
      token: "t",
      now: () => NOW,
      sleep: async () => {},
      fetch: async (url, init) => {
        const { pathname, searchParams } = new URL(url);
        sent.push(pathname);
        const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
        return Response.json(reply(pathname, searchParams, body));
      },
    });
    return { hubspot, sent };
  }

  test("get answers every associated id, not only the ones that came with the record", async () => {
    const { hubspot, sent } = portal((path, query) => {
      if (!path.includes("/associations/"))
        return {
          id: "7",
          properties: { email: "someone@example.com" },
          associations: {
            companies: { results: [{ id: "c1", type: "contact_to_company" }] },
            // HubSpot writes the name of this type with a space.
            "line items": {
              results: [{ id: "1", type: "x" }],
              paging: { next: { after: "1", link: "" } },
            },
          },
        };
      return query.get("after") === null
        ? {
            results: [{ toObjectId: 1 }, { toObjectId: 2 }],
            paging: { next: { after: "2", link: "" } },
          }
        : { results: [{ toObjectId: 3 }] };
    });
    const found = await hubspot.get("contacts", "someone@example.com", {
      idProperty: "email",
      associations: ["companies", "line_items"],
    });
    expect(found.associations).toEqual({ companies: ["c1"], "line items": ["1", "2", "3"] });
    expect(sent.slice(1).every((path) => path.endsWith("/7/associations/line_items"))).toBe(true);
  });

  test("batchList reads the second page of any number of records", async () => {
    const ids = Array.from({ length: 1_001 }, (_, index) => String(index));
    const { hubspot } = portal((_path, _query, body) => ({
      results: (body as { inputs: { id: string; after?: string }[] }).inputs.map((input) => ({
        from: { id: input.id },
        to: [{ toObjectId: input.after === undefined ? 1 : 2, associationTypes: [] }],
        ...(input.after === undefined ? { paging: { next: { after: "a" } } } : {}),
      })),
    }));
    const found = await hubspot.associations.batchList("contacts", "companies", ids);
    expect([...found.values()].filter((linked) => linked.length === 2)).toHaveLength(ids.length);
  });
});
