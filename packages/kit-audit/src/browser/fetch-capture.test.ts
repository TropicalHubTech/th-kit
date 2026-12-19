import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { installFetchCapture, parseJsonBody, pathOf } from "./fetch-capture.ts";
import type { AuditedRequest } from "../core/index.ts";

function setup(
  respond: () => Promise<Response> = async () => ({ status: 200 }) as Response,
  extra: Partial<Parameters<typeof installFetchCapture>[0]> = {},
) {
  const original = vi.fn(async (..._args: unknown[]) => respond());
  const host = { fetch: original as unknown as typeof fetch };
  const seen: AuditedRequest[] = [];
  let time = 100;
  const uninstall = installFetchCapture({
    host,
    onRequest: (request) => seen.push(request),
    now: () => (time += 25),
    baseUrl: "https://app.test/screen",
    ...extra,
  });
  return { host, original, seen, uninstall };
}

describe("reporting", () => {
  it("reports method, path without query, status, duration and body (parsed)", async () => {
    const t = setup();
    const response = await t.host.fetch("https://api.test/items/1?token=abc", {
      method: "PATCH",
      body: JSON.stringify({ name: "x" }),
    });
    expect(response.status).toBe(200);
    expect(t.seen).toEqual([
      {
        method: "PATCH",
        path: "/items/1",
        status: 200,
        ms: 25,
        failure: undefined,
        body: { name: "x" },
      },
    ]);
  });

  it("defaults to GET, accepts URL and Request-like inputs and resolves relative paths", async () => {
    const t = setup();
    await t.host.fetch(new URL("https://api.test/a"));
    await t.host.fetch({
      url: "/rel?x=1",
      method: "DELETE",
    } as unknown as Request);
    expect(t.seen.map(({ method, path }) => [method, path])).toEqual([
      ["GET", "/a"],
      ["DELETE", "/rel"],
    ]);
  });

  it("reports status 0 and the message when the call throws, and rethrows the same error", async () => {
    const failure = new TypeError("Failed to fetch");
    const t = setup(async () => {
      throw failure;
    });
    await expect(t.host.fetch("/x")).rejects.toBe(failure);
    expect(t.seen[0]).toMatchObject({ status: 0, failure: "Failed to fetch" });
  });

  it("reports a non-Error rejection as text", async () => {
    const t = setup(async () => {
      throw "plain";
    });
    await expect(t.host.fetch("/x")).rejects.toBe("plain");
    expect(t.seen[0]!.failure).toBe("plain");
  });

  it("never lets a failing reporter change the result", async () => {
    const t = setup(undefined, {
      onRequest: () => {
        throw new Error("reporter broke");
      },
    });
    await expect(t.host.fetch("/x")).resolves.toMatchObject({ status: 200 });
  });

  it("passes ignored URLs through untouched and unreported", async () => {
    const t = setup(undefined, { ignoreUrl: (url) => url.endsWith("/audit") });
    const init = { method: "POST" };
    await t.host.fetch("/audit", init);
    expect(t.seen).toEqual([]);
    expect(t.original).toHaveBeenCalledWith("/audit", init);
  });

  it("never records body values: a non-JSON body is not even parsed", async () => {
    const t = setup();
    await t.host.fetch("/x", { method: "POST", body: "secret=1" });
    expect(t.seen[0]!.body).toBeUndefined();
  });
});

describe("uninstall", () => {
  it("restores the original, but not over someone who wrapped after us", () => {
    const t = setup();
    const wrapped = t.host.fetch;
    t.uninstall();
    expect<unknown>(t.host.fetch).toBe(t.original);

    const t2 = setup();
    const later = vi.fn() as unknown as typeof fetch;
    t2.host.fetch = later;
    t2.uninstall();
    expect(t2.host.fetch).toBe(later);
    expect(wrapped).not.toBe(t.original);
  });

  it("does nothing when there is no fetch to wrap", () => {
    const uninstall = installFetchCapture({
      host: {} as { fetch: typeof fetch },
      onRequest: () => undefined,
    });
    expect(uninstall()).toBeUndefined();
  });
});

describe("correlation headers (opt-in)", () => {
  const correlation = {
    sessionId: "sess-1",
    isOwnUrl: (url: URL) => url.host === "api.test",
    createRequestId: () => "req-1",
  };

  it("adds the session and request id to the owner API only and shows the id in the report", async () => {
    const t = setup(undefined, { correlation });
    await t.host.fetch("https://api.test/a", { headers: { "X-Other": "1" } });
    await t.host.fetch("https://third.party/b");
    const own = t.original.mock.calls[0]![1] as RequestInit;
    const headers = new Headers(own.headers);
    expect(headers.get("X-Audit-Session")).toBe("sess-1");
    expect(headers.get("X-Request-Id")).toBe("req-1");
    expect(headers.get("X-Other")).toBe("1");
    expect(t.original.mock.calls[1]![1]).toBeUndefined();
    expect(t.seen[0]!.requestId).toBe("req-1");
  });

  it("honors custom header names and keeps the headers of a Request input", async () => {
    const t = setup(undefined, {
      correlation: {
        ...correlation,
        sessionHeader: "X-S",
        requestHeader: "X-R",
      },
    });
    await t.host.fetch(new Request("https://api.test/c", { headers: { "X-Keep": "y" } }));
    const headers = new Headers((t.original.mock.calls[0]![1] as RequestInit).headers);
    expect(headers.get("X-S")).toBe("sess-1");
    expect(headers.get("X-R")).toBe("req-1");
    expect(headers.get("X-Keep")).toBe("y");
  });

  it("generates a request id by default and survives an unparseable URL", async () => {
    const t = setup(undefined, {
      correlation: { sessionId: "s", isOwnUrl: () => true },
    });
    await t.host.fetch("https://api.test/a");
    const id = t.seen[0]!.requestId!;
    expect(id.length).toBeGreaterThan(6);
    await t.host.fetch("http://");
    expect(t.original.mock.calls[1]![1]).toBeUndefined();
  });
});

describe("helpers", () => {
  it("pathOf strips query and hash and survives garbage", () => {
    expect(pathOf("https://a.test/x/y?q=1#h")).toBe("/x/y");
    expect(pathOf("/rel?q", "https://a.test/")).toBe("/rel");
    expect(pathOf("http://")).toBe("http://");
  });

  it("parseJsonBody parses strings only", () => {
    expect(parseJsonBody('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonBody("nope")).toBeUndefined();
    expect(parseJsonBody({ a: 1 })).toBeUndefined();
  });
});

describe("resilience", () => {
  it("never fails the application call when ignoreUrl or createRequestId throw", async () => {
    const boom = () => {
      throw new Error("boom");
    };
    const t = setup(undefined, { ignoreUrl: boom });
    await expect(t.host.fetch("https://api.test/a")).resolves.toMatchObject({
      status: 200,
    });
    const u = setup(undefined, {
      correlation: {
        sessionId: "s",
        isOwnUrl: () => true,
        createRequestId: boom,
      },
    });
    await expect(u.host.fetch("https://api.test/a")).resolves.toMatchObject({
      status: 200,
    });
    expect(u.original).toHaveBeenCalledTimes(1);
  });
});
