import { afterEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditBatch } from "../core/index.ts";
import { installFetchCapture } from "./fetch-capture.ts";
import { createHttpTransport } from "./http-transport.ts";

const batch: AuditBatch = {
  sessionId: "s",
  sentAt: 1,
  openedAt: 0,
  userId: "u",
  version: "v",
  screen: "1x1",
  events: [{ n: 1, at: 1, kind: "info", text: "olá" }],
};

const reply = (status: number) => vi.fn(async (..._args: unknown[]) => ({ status }) as Response);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("send", () => {
  it("posts the batch as JSON to the route and returns ok", async () => {
    const fetcher = reply(200);
    const transport = createHttpTransport({
      url: "https://api.test/audit/1",
      fetcher: fetcher as unknown as typeof fetch,
      headers: { "X-Key": "k" },
    });
    await expect(transport.send(batch)).resolves.toEqual({ ok: true });
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.test/audit/1");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({
      "Content-Type": "application/json",
      "X-Key": "k",
    });
    expect(JSON.parse(init.body as string)).toEqual(batch);
    expect(init).not.toHaveProperty("keepalive");
  });

  it("uses text/plain, keepalive and no extra headers on the end-of-life path (no preflight)", async () => {
    const fetcher = reply(200);
    const transport = createHttpTransport({
      url: "https://api.test/a",
      fetcher: fetcher as unknown as typeof fetch,
      headers: { "X-Key": "k" },
    });
    await transport.send(batch, { keepalive: true });
    const init = fetcher.mock.calls[0]![1] as RequestInit;
    expect(init.keepalive).toBe(true);
    expect(init.headers).toEqual({
      Accept: "application/json",
      "Content-Type": "text/plain;charset=UTF-8",
    });
  });

  it("maps statuses through the shared table (404 fatal, 502 refusal, 503 retry)", async () => {
    const results = [];
    for (const status of [404, 502, 503]) {
      const transport = createHttpTransport({
        url: "/a",
        fetcher: reply(status) as unknown as typeof fetch,
      });
      results.push(await transport.send(batch));
    }
    expect(results).toEqual([
      { ok: false, retry: false, fatal: true },
      { ok: false, retry: false },
      { ok: false, retry: true },
    ]);
  });

  it("treats a network failure as retryable", async () => {
    const transport = createHttpTransport({
      url: "/a",
      fetcher: vi.fn().mockRejectedValue(new TypeError("offline")) as unknown as typeof fetch,
    });
    await expect(transport.send(batch)).resolves.toEqual({
      ok: false,
      retry: true,
    });
  });

  it("aborts the request after the send timeout", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(
      (_url: unknown, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal!.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    const transport = createHttpTransport({
      url: "/a",
      fetcher: fetcher as unknown as typeof fetch,
      sendTimeoutMs: 1_000,
    });
    const result = transport.send(batch);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(result).resolves.toEqual({ ok: false, retry: true });
  });

  it("gives up for good with no URL, without touching the network", async () => {
    const fetcher = reply(200);
    const transport = createHttpTransport({
      url: () => "",
      fetcher: fetcher as unknown as typeof fetch,
    });
    await expect(transport.send(batch)).resolves.toEqual({
      ok: false,
      retry: false,
      fatal: true,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("falls back to the global fetch and follows a changing URL", async () => {
    const fetchSpy = reply(200);
    vi.stubGlobal("fetch", fetchSpy);
    let id = 1;
    const transport = createHttpTransport({ url: () => `/audit/${id}` });
    await transport.send(batch);
    id = 2;
    await transport.send(batch);
    expect(fetchSpy.mock.calls.map((call) => call[0])).toEqual(["/audit/1", "/audit/2"]);
  });
});

describe("dynamic url and headers", () => {
  it("evaluates async url and headers at every send, and skips headers on keepalive", async () => {
    const fetcher = reply(200);
    let n = 0;
    const transport = createHttpTransport({
      url: async () => `/a?v=${++n}`,
      headers: async () => ({ "X-Key": `k${n}` }),
      fetcher: fetcher as unknown as typeof fetch,
    });
    await transport.send(batch);
    await transport.send(batch, { keepalive: true });
    const [first, second] = fetcher.mock.calls as unknown as [string, RequestInit][];
    expect(first![0]).toBe("/a?v=1");
    expect(first![1].headers).toMatchObject({ "X-Key": "k1" });
    expect(second![0]).toBe("/a?v=2");
    expect(second![1].headers).not.toHaveProperty("X-Key");
  });

  it("turns a throwing or rejecting url/headers function into a retry", async () => {
    const fetcher = reply(200);
    const make = (options: object) =>
      createHttpTransport({
        url: "/a",
        fetcher: fetcher as unknown as typeof fetch,
        ...options,
      });
    for (const transport of [
      make({
        url: () => {
          throw new Error("x");
        },
      }),
      make({ url: async () => Promise.reject(new Error("x")) }),
      make({ headers: () => Promise.reject(new Error("x")) }),
    ]) {
      await expect(transport.send(batch)).resolves.toEqual({
        ok: false,
        retry: true,
      });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses a sync url function on the beacon and gives up on an async one", () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { sendBeacon });
    expect(createHttpTransport({ url: () => "/a?t=1" }).beacon!(batch)).toBe(true);
    expect((sendBeacon.mock.calls as unknown as string[][])[0]![0]).toBe("/a?t=1");
    expect(createHttpTransport({ url: async () => "/a?t=2" }).beacon!(batch)).toBe(false);
    expect(sendBeacon).toHaveBeenCalledTimes(1);
  });

  it("never lets an Authorization value or a query token reach the record or the logs", async () => {
    const original = vi.fn(async () => ({ status: 200 }) as Response);
    const host = { fetch: original as unknown as typeof fetch };
    const recorded: string[] = [];
    const uninstall = installFetchCapture({
      host,
      onRequest: (request) => recorded.push(JSON.stringify(request)),
    });
    vi.stubGlobal("fetch", host.fetch);
    const logs = ["log", "info", "warn", "error", "debug"].map((method) =>
      vi.spyOn(console, method as "log").mockImplementation(() => {}),
    );
    try {
      const transport = createHttpTransport({
        url: async () => "https://audit.test/x?token=SECRET-QUERY",
        headers: () => ({ Authorization: "Bearer SECRET-HEADER" }),
      });
      await transport.send(batch);
      const body = (original.mock.calls[0] as unknown as [string, RequestInit])[1].body as string;
      const everything = [
        body,
        ...recorded,
        ...logs.flatMap((spy) => spy.mock.calls.map((c) => JSON.stringify(c))),
      ].join("\n");
      expect(everything).not.toMatch(/SECRET-(QUERY|HEADER)|Bearer/);
      expect(recorded).toEqual([]);
    } finally {
      uninstall();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});

describe("beacon", () => {
  it("sends the batch as text/plain through navigator.sendBeacon", async () => {
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { sendBeacon });
    const transport = createHttpTransport({ url: "/audit/1" });
    expect(transport.beacon!(batch)).toBe(true);
    const [url, blob] = sendBeacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe("/audit/1");
    expect(blob.type.toLowerCase()).toBe("text/plain;charset=utf-8");
    expect(JSON.parse(await blob.text())).toEqual(batch);
  });

  it("returns false when the browser refuses", () => {
    vi.stubGlobal("navigator", { sendBeacon: () => false });
    expect(createHttpTransport({ url: "/a" }).beacon!(batch)).toBe(false);
  });

  it("returns false with no URL, no sendBeacon, no navigator or when it throws", () => {
    vi.stubGlobal("navigator", { sendBeacon: () => true });
    expect(createHttpTransport({ url: "" }).beacon!(batch)).toBe(false);
    vi.stubGlobal("navigator", {});
    expect(createHttpTransport({ url: "/a" }).beacon!(batch)).toBe(false);
    vi.stubGlobal("navigator", undefined);
    expect(createHttpTransport({ url: "/a" }).beacon!(batch)).toBe(false);
    vi.stubGlobal("navigator", {
      sendBeacon: () => {
        throw new Error("boom");
      },
    });
    expect(createHttpTransport({ url: "/a" }).beacon!(batch)).toBe(false);
  });
});

describe("capture", () => {
  it("sends past the fetch capture, so the audit never records itself", async () => {
    const original = vi.fn(async () => ({ status: 200 }) as Response);
    const host = { fetch: original as unknown as typeof fetch };
    const seen = vi.fn();
    const uninstall = installFetchCapture({ host, onRequest: seen });
    vi.stubGlobal("fetch", host.fetch);
    try {
      const transport = createHttpTransport({ url: "https://audit.test/x" });
      await transport.send(batch);
      expect(original).toHaveBeenCalledTimes(1);
      expect(seen).not.toHaveBeenCalled();
    } finally {
      uninstall();
      vi.unstubAllGlobals();
    }
  });
});
