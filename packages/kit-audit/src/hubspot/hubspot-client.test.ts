import { afterEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import {
  createHubspotClient,
  getHubspot429DelayMs,
  parseRetryAfterMs,
  type HubspotError,
} from "./hubspot-client.ts";

function jsonResponse(
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers,
  });
}

type FetchCall = { url: string; init: RequestInit };

function fakeFetch(responses: Array<Response | Error>) {
  const calls: FetchCall[] = [];
  const queue = [...responses];
  const fetchFake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = queue.shift();
    if (next === undefined) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  });
  return { fetch: fetchFake as unknown as typeof fetch, calls };
}

async function failureOf(promise: Promise<unknown>): Promise<HubspotError> {
  try {
    await promise;
  } catch (error) {
    return error as HubspotError;
  }
  throw new Error("the call did not fail");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("parseRetryAfterMs", () => {
  it("reads seconds and dates, and says null for nothing usable", () => {
    expect(parseRetryAfterMs("3")).toBe(3000);
    expect(parseRetryAfterMs(" 0 ")).toBe(0);
    expect(parseRetryAfterMs(["7", "9"])).toBe(7000);
    expect(parseRetryAfterMs("Thu, 01 Jan 1970 00:00:10 GMT", 4_000)).toBe(6000);
    expect(parseRetryAfterMs("Thu, 01 Jan 1970 00:00:01 GMT", 4_000)).toBe(0);
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs(undefined)).toBeNull();
    expect(parseRetryAfterMs("")).toBeNull();
    expect(parseRetryAfterMs([])).toBeNull();
    expect(parseRetryAfterMs("soon")).toBeNull();
  });
});

describe("getHubspot429DelayMs", () => {
  it("respects Retry-After with a one second floor", () => {
    const headers = new Headers({ "Retry-After": "12" });
    expect(getHubspot429DelayMs({ headers }, 0)).toBe(12_000);
    expect(getHubspot429DelayMs({ headers: new Headers({ "Retry-After": "0" }) }, 3)).toBe(1000);
  });

  it("reads plain header objects, in any case", () => {
    expect(getHubspot429DelayMs({ headers: { "retry-after": "2" } }, 0)).toBe(2000);
    expect(getHubspot429DelayMs({ headers: { "Retry-After": 4 } }, 0)).toBe(4000);
  });

  it("backs off exponentially without the header, up to five minutes", () => {
    expect(getHubspot429DelayMs(undefined, 0)).toBe(5000);
    expect(getHubspot429DelayMs({ headers: {} }, 1)).toBe(10_000);
    expect(getHubspot429DelayMs({ headers: null }, 2)).toBe(20_000);
    expect(getHubspot429DelayMs(undefined, 20)).toBe(300_000);
  });
});

describe("createHubspotClient", () => {
  it("fails with status 500 and no call when there is no token", async () => {
    const { fetch, calls } = fakeFetch([]);
    for (const token of [undefined, "", "   "]) {
      const error = await failureOf(createHubspotClient({ token, fetch }).request("get", "/x"));
      expect(error).toMatchObject({
        status: 500,
        message: "HubSpot API token is not configured",
      });
    }
    expect(calls).toEqual([]);
  });

  it("sends the token, the JSON body and the method, and returns the parsed body", async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, { id: "1" })]);
    const client = createHubspotClient({ token: "secret", fetch });
    await expect(client.request("patch", "/crm/v3/objects/deals/1", { a: 1 })).resolves.toEqual({
      id: "1",
    });
    expect(calls[0]?.url).toBe("https://api.hubapi.com/crm/v3/objects/deals/1");
    expect(calls[0]?.init.method).toBe("PATCH");
    expect(calls[0]?.init.body).toBe('{"a":1}');
    expect(calls[0]?.init.headers).toEqual({
      Authorization: "Bearer secret",
      "Content-Type": "application/json",
    });
  });

  it("sends no body without data, accepts an absolute url of the same host and a custom base url", async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, {}), jsonResponse(200, {})]);
    const client = createHubspotClient({
      token: "t",
      fetch,
      baseUrl: "https://example.test",
    });
    await client.request("get", "/a");
    await client.request("get", "https://example.test/b");
    expect(calls[0]?.url).toBe("https://example.test/a");
    expect(calls[0]?.init).not.toHaveProperty("body");
    expect(calls[1]?.url).toBe("https://example.test/b");
  });

  it("returns undefined for an empty body and the text for a body that is not JSON", async () => {
    const { fetch } = fakeFetch([
      new Response(null, { status: 204 }),
      new Response("plain text", { status: 200 }),
    ]);
    const client = createHubspotClient({ token: "t", fetch });
    await expect(client.request("get", "/a")).resolves.toBeUndefined();
    await expect(client.request("get", "/a")).resolves.toBe("plain text");
  });

  it("throws an error with status, message and body for a non-2xx answer", async () => {
    const { fetch } = fakeFetch([
      jsonResponse(400, { message: "bad property" }),
      jsonResponse(500),
      jsonResponse(403, { message: "no scope" }),
      jsonResponse(401, { message: "bad token" }),
    ]);
    const client = createHubspotClient({ token: "t", fetch });
    const first = await failureOf(client.request("get", "/a"));
    expect(first).toMatchObject({
      status: 400,
      message: "bad property",
      details: { message: "bad property" },
    });
    expect(first.fatal).toBeUndefined();
    const second = await failureOf(client.request("get", "/a"));
    expect(second).toMatchObject({
      status: 500,
      message: "HubSpot API request failed with status 500",
    });
    const third = await failureOf(client.request("get", "/a"));
    const fourth = await failureOf(client.request("get", "/a"));
    expect(third.fatal).toBe(true);
    expect(fourth.fatal).toBe(true);
  });

  it("passes a network failure through, without status", async () => {
    const { fetch } = fakeFetch([new Error("socket hang up")]);
    const error = await failureOf(createHubspotClient({ token: "t", fetch }).request("get", "/a"));
    expect(error.message).toBe("socket hang up");
    expect(error.status).toBeUndefined();
  });

  it("repeats on 429 waiting what Retry-After says, then answers", async () => {
    const { fetch, calls } = fakeFetch([
      jsonResponse(429, {}, { "Retry-After": "3" }),
      jsonResponse(429, {}),
      jsonResponse(200, { ok: true }),
    ]);
    const sleep = vi.fn(async (_ms: number) => undefined);
    const client = createHubspotClient({ token: "t", fetch, sleep });
    await expect(client.request("get", "/a")).resolves.toEqual({ ok: true });
    expect(sleep.mock.calls).toEqual([[3000], [10_000]]);
    expect(calls).toHaveLength(3);
  });

  it("does not wait for a 429 when retryOn429 is false", async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(429, { message: "slow down" })]);
    const sleep = vi.fn(async (_ms: number) => undefined);
    const error = await failureOf(
      createHubspotClient({ token: "t", fetch, sleep }).request("get", "/a", undefined, {
        retryOn429: false,
      }),
    );
    expect(error).toMatchObject({ status: 429, message: "slow down" });
    expect(sleep).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it("gives up after maxRetries and raises the 429", async () => {
    const { fetch, calls } = fakeFetch(
      Array.from({ length: 5 }, () => jsonResponse(429, { message: "slow" })),
    );
    const sleep = vi.fn(async (_ms: number) => undefined);
    const client = createHubspotClient({ token: "t", fetch, sleep });
    const error = await failureOf(client.request("get", "/a", undefined, { maxRetries: 2 }));
    expect(error).toMatchObject({ status: 429, message: "slow" });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(calls).toHaveLength(3);
    const capped = createHubspotClient({
      token: "t",
      fetch,
      sleep,
      maxRetries: 0,
    });
    expect(await failureOf(capped.request("get", "/a"))).toMatchObject({
      status: 429,
    });
  });

  it("never sends the token to an absolute URL of another host", async () => {
    const { fetch, calls } = fakeFetch([jsonResponse(200, { ok: true })]);
    const client = createHubspotClient({ token: "secret-token", fetch });
    for (const url of [
      "https://evil.example/steal",
      "//evil.example/steal",
      "https://api.hubapi.com.evil.example/x",
    ]) {
      const error = await failureOf(client.request("get", url));
      expect(error.code).toBe("HUBSPOT_FOREIGN_HOST");
      expect(error.message).not.toContain("secret-token");
    }
    expect(calls).toHaveLength(0);
    await expect(
      client.request("get", "https://api.hubapi.com/crm/v3/next?after=2"),
    ).resolves.toEqual({ ok: true });
    expect(calls).toHaveLength(1);
  });

  it("waits with real timers by default", async () => {
    vi.useFakeTimers();
    const { fetch } = fakeFetch([
      jsonResponse(429, {}, { "Retry-After": "2" }),
      jsonResponse(200, { ok: true }),
    ]);
    const pending = createHubspotClient({ token: "t", fetch }).request("get", "/a");
    await vi.advanceTimersByTimeAsync(1900);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it("uses the injected clock for a Retry-After given as a date", async () => {
    const { fetch } = fakeFetch([
      jsonResponse(429, {}, { "Retry-After": "Thu, 01 Jan 1970 00:00:09 GMT" }),
      jsonResponse(200, {}),
    ]);
    const sleep = vi.fn(async (_ms: number) => undefined);
    await createHubspotClient({
      token: "t",
      fetch,
      sleep,
      now: () => 2000,
    }).request("get", "/a");
    expect(sleep).toHaveBeenCalledWith(7000);
  });

  it("aborts after the deadline with a timeout error", async () => {
    vi.useFakeTimers();
    const hanging = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const client = createHubspotClient({
      token: "t",
      fetch: hanging as unknown as typeof fetch,
    });
    const result = failureOf(client.request("get", "/a", undefined, { timeoutMs: 15_000 }));
    await vi.advanceTimersByTimeAsync(15_001);
    const error = await result;
    expect(error).toMatchObject({ code: "HUBSPOT_TIMEOUT" });
    expect(error.status).toBeUndefined();
    expect(error.message).toContain("15000");
  });

  it("does not keep a timer after a quick answer", async () => {
    vi.useFakeTimers();
    const { fetch } = fakeFetch([jsonResponse(200, {})]);
    await createHubspotClient({ token: "t", fetch }).request("get", "/a", undefined, {
      timeoutMs: 15_000,
    });
    expect(vi.getTimerCount()).toBe(0);
  });
});
