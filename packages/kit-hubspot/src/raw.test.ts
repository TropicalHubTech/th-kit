import { describe, expect, test } from "bun:test";
import { createFakeHubspot } from "./fake.ts";
import { createHubspot, createRawHubspot, type RawAnswer } from "./index.ts";
import { HubspotError } from "./errors.ts";
import type { HubspotOptions } from "./transport.ts";

/** A raw channel whose every call gets the next answer of `answers` (the last one repeats). */
function answering(
  answers: (() => Response | Promise<Response>)[],
  options: Partial<HubspotOptions> = {},
) {
  const sent: { url: string; init: RequestInit }[] = [];
  const waits: number[] = [];
  const raw = createRawHubspot({
    token: "t",
    sleep: async (ms) => void waits.push(ms),
    fetch: async (url, init) => {
      sent.push({ url, init });
      const answer = answers[Math.min(sent.length, answers.length) - 1] as () => Response;
      return answer();
    },
    ...options,
  });
  return { raw, sent, waits };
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

const get = { method: "GET", path: "/crm/objects/2026-09/contacts/1" } as const;
const rateLimited = (headers: Record<string, string> = {}, body = "slow down") =>
  new Response(body, { status: 429, headers });

describe("a raw call", () => {
  test.each([
    [200, '{"ok":true}', "application/json"],
    [401, "unauthorized", "text/plain"],
    [403, '{"category":"MISSING_SCOPES"}', "application/json"],
    [404, "<html>none</html>", "text/html"],
    [500, "broken", "text/plain"],
  ])("gives back a %p as it came, without an error or a second try", async (status, text, type) => {
    const { raw, sent } = answering([
      () => new Response(text, { status, headers: { "content-type": type } }),
    ]);
    const answer: RawAnswer = await raw.send(get);
    expect(answer).toEqual({ status, contentType: type, text });
    expect(sent).toHaveLength(1);
  });

  test("brings no content type when the answer has none", async () => {
    const { raw } = answering([() => new Response(null, { status: 204 })]);
    expect(await raw.send(get)).toEqual({ status: 204, contentType: null, text: "" });
  });

  test("sends the token, the body and its content type, and never follows a redirect", async () => {
    let current = "first";
    const { raw, sent } = answering([() => new Response("{}")], { token: () => current });
    await raw.send({
      method: "POST",
      path: "/crm/objects/2026-09/contacts?x=1",
      body: { contentType: "application/json; charset=utf-8", text: '{"a":1}' },
    });
    current = "second";
    await raw.send(get);
    const [first, second] = sent;
    expect(first?.url).toBe("https://api.hubapi.com/crm/objects/2026-09/contacts?x=1");
    expect(first?.init.method).toBe("POST");
    expect(first?.init.body).toBe('{"a":1}');
    expect(first?.init.redirect).toBe("manual");
    expect(new Headers(first?.init.headers).get("authorization")).toBe("Bearer first");
    expect(new Headers(first?.init.headers).get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    expect(new Headers(second?.init.headers).get("authorization")).toBe("Bearer second");
    expect(new Headers(second?.init.headers).has("content-type")).toBe(false);
    expect(second?.init.body).toBeUndefined();
  });

  test("a redirect comes back as the answer", async () => {
    const { raw, sent } = answering([
      () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/" } }),
    ]);
    expect((await raw.send(get)).status).toBe(302);
    expect(sent).toHaveLength(1);
  });

  test("sends a form as is, with no content type of its own", async () => {
    const { raw, sent } = answering([() => new Response("{}")]);
    const form = new FormData();
    form.set("file", new Blob(["x"]), "a.txt");
    await raw.send({ method: "POST", path: "/files/2026-09/files", form });
    expect(sent[0]?.init.body).toBe(form);
    expect(new Headers(sent[0]?.init.headers).has("content-type")).toBe(false);
  });

  test("works over the fake portal's fetch", async () => {
    const fake = createFakeHubspot({ env: {} });
    const id = fake.seed("contacts", { email: "ada@example.com" });
    const raw = createRawHubspot({ token: "t", baseUrl: "http://localhost:1", fetch: fake.fetch });
    const answer = await raw.send({ method: "GET", path: `/crm/objects/2026-09/contacts/${id}` });
    expect([answer.status, JSON.parse(answer.text).id]).toEqual([200, id]);
  });
});

describe("the path of a raw call", () => {
  test.each([
    "crm/objects/2026-09/contacts",
    "",
    "//other.example.com/x",
    "https://other.example.com/x",
    "/\\other.example.com/x",
    "/\\/other.example.com/x",
  ])("%p is refused as validation and nothing is sent", async (path) => {
    const { raw, sent } = answering([() => new Response("{}")]);
    expect((await failureOf(raw.send({ method: "GET", path }))).kind).toBe("validation");
    expect(sent).toEqual([]);
  });

  test("keeps the prefix of the base URL, and a body together with a form is refused", async () => {
    const { raw, sent } = answering([() => new Response("{}")], {
      baseUrl: "http://127.0.0.1:9/api",
    });
    await raw.send(get);
    expect(sent[0]?.url).toBe("http://127.0.0.1:9/api/crm/objects/2026-09/contacts/1");
    const both = { ...get, method: "POST", body: { contentType: "text/plain", text: "" } } as const;
    expect((await failureOf(raw.send({ ...both, form: new FormData() }))).kind).toBe("validation");
    expect(sent).toHaveLength(1);
  });
});

describe("a 429 of a raw call", () => {
  test("waits what Retry-After says, then the interval header, then the window, and tries again", async () => {
    const { raw, sent, waits } = answering([
      () => rateLimited({ "retry-after": "2" }),
      () => rateLimited({ "x-hubspot-ratelimit-interval-milliseconds": "4000" }),
      () => rateLimited(),
      () => new Response("done"),
    ]);
    expect((await raw.send(get)).text).toBe("done");
    expect([sent.length, waits]).toEqual([4, [2_000, 4_000, 10_000]]);
  });

  test("waits one second on a search path and rateWindowMs on every path when given", async () => {
    const search = answering([() => rateLimited(), () => new Response("ok")]);
    await search.raw.send({ method: "POST", path: "/crm/objects/2026-09/contacts/search" });
    expect(search.waits).toEqual([1_000]);
    const custom = answering([() => rateLimited(), () => new Response("ok")], {
      rateWindowMs: 700,
    });
    await custom.raw.send({ method: "POST", path: "/crm/objects/2026-09/contacts/search" });
    expect(custom.waits).toEqual([700]);
  });

  test("on the last attempt the 429 itself comes back, not an error", async () => {
    const { raw, sent, waits } = answering([() => rateLimited({ "retry-after": "1" }, "still")], {
      maxAttempts: 3,
    });
    const answer = await raw.send(get);
    expect([answer.status, answer.text]).toEqual([429, "still"]);
    expect([sent.length, waits]).toEqual([3, [1_000, 1_000]]);
  });

  test("the daily policy comes back at once", async () => {
    const { raw, sent, waits } = answering([
      () => Response.json({ policyName: "DAILY" }, { status: 429 }),
    ]);
    const answer = await raw.send(get);
    expect([answer.status, sent.length, waits]).toEqual([429, 1, []]);
  });

  test("a wait over maxRetryWaitMs comes back, unless shouldCapRetryWait cuts it", async () => {
    const long = () => rateLimited({ "retry-after": "600" });
    const ends = answering([long, () => new Response("ok")]);
    expect((await ends.raw.send(get)).status).toBe(429);
    expect([ends.sent.length, ends.waits]).toEqual([1, []]);
    const cut = answering([long, () => new Response("ok")], { shouldCapRetryWait: true });
    expect((await cut.raw.send(get)).status).toBe(200);
    expect(cut.waits).toEqual([30_000]);
  });

  test("a write is repeated too: a 429 was refused before it ran", async () => {
    const { raw, sent } = answering([
      () => rateLimited({ "retry-after": "1" }),
      () => new Response("ok"),
    ]);
    await raw.send({ method: "DELETE", path: "/crm/objects/2026-09/contacts/1" });
    expect(sent).toHaveLength(2);
  });
});

describe("a raw call that gets no answer", () => {
  const down = () => {
    throw Object.assign(new TypeError("reaching /contacts/jane@example.com"), {
      code: "ECONNREFUSED",
    });
  };

  test("fails as unavailable for a GET and unknown_outcome for any other method, once", async () => {
    for (const [method, kind] of [
      ["GET", "unavailable"],
      ["POST", "unknown_outcome"],
      ["PUT", "unknown_outcome"],
      ["PATCH", "unknown_outcome"],
      ["DELETE", "unknown_outcome"],
    ] as const) {
      const { raw, sent } = answering([down]);
      const error = await failureOf(raw.send({ method, path: "/crm/objects/2026-09/contacts/1" }));
      expect([error.kind, error.cause, sent.length]).toEqual([
        kind,
        { name: "TypeError", code: "ECONNREFUSED" },
        1,
      ]);
      expect(Bun.inspect(error)).not.toContain("jane@example.com");
    }
  });

  test("a timeout ends the attempt with the same error", async () => {
    const { raw } = answering(
      [
        () =>
          new Promise<Response>(() => {
            /* never answers */
          }),
      ],
      {
        timeoutMs: 20,
        fetch: (_url, init) =>
          new Promise((_done, fail) =>
            init.signal?.addEventListener("abort", () => fail(init.signal?.reason)),
          ),
      },
    );
    expect((await failureOf(raw.send(get))).kind).toBe("unavailable");
  });
});

describe("the token of a raw call", () => {
  test("a function that throws gives its own failure back and nothing is sent", async () => {
    const stored = new Error("vault has no entry");
    const { raw, sent } = answering([() => new Response("{}")], {
      token: () => {
        throw stored;
      },
    });
    const error = await failureOf(raw.send(get));
    expect(error.tokenFailure()).toBe(stored);
    expect(sent).toEqual([]);
  });

  test("an empty one or one with odd characters is refused as auth, without a status", async () => {
    for (const token of ["  ", "abc\u0001def", "has space"]) {
      const { raw, sent } = answering([() => new Response("{}")], { token: () => token });
      const error = await failureOf(raw.send(get));
      expect([error.kind, error.status, sent.length]).toEqual(["auth", null, 0]);
    }
  });

  test("is declared like the client's: a missing one fails at boot", () => {
    expect(() => createRawHubspot({ token: "" })).toThrow();
    expect(() => createHubspot({ token: "" })).toThrow();
  });
});
