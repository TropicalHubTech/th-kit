import { AsyncResource } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditBatch, AuditTransport } from "../core/index.ts";
import { currentAuditContext } from "./context.ts";
import {
  createServerAudit,
  type AuditHttpRequest,
  type AuditHttpResponse,
  type ServerAuditOptions,
} from "./server-audit.ts";

let sent: AuditBatch[];
const transport: AuditTransport = {
  send: async (batch) => {
    sent.push(structuredClone(batch));
    return { ok: true };
  },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(2_000_000);
  sent = [];
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(extra: Partial<ServerAuditOptions> = {}) {
  const resolveTransport = vi.fn(() => transport);
  const audit = createServerAudit({
    version: "2.0.0",
    resolveTransport,
    createRequestId: () => "gen-1",
    ...extra,
  });
  return { audit, resolveTransport };
}

function exchange(
  init: {
    method?: string;
    url?: string;
    headers?: Record<string, string | string[]>;
    body?: unknown;
    status?: number;
  } = {},
) {
  const request: AuditHttpRequest = {
    method: init.method ?? "POST",
    url: init.url ?? "/items?token=abc",
    headers: init.headers ?? { "x-audit-session": "sess-abc123" },
    body: init.body,
  };
  const emitter = new EventEmitter();
  const headers: Record<string, string> = {};
  const response = Object.assign(emitter, {
    statusCode: init.status ?? 200,
    headersSent: false,
    writableFinished: true,
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
  }) as unknown as AuditHttpResponse & EventEmitter;
  return { request, response, headers };
}

function run(
  audit: ReturnType<typeof createServerAudit>,
  ex: ReturnType<typeof exchange>,
  inside: () => void = () => undefined,
) {
  const next = vi.fn(inside);
  audit.middleware(ex.request, ex.response, next);
  return next;
}

describe("middleware", () => {
  it("does not create a recorder when authorizeSession says no (or throws), and asks once per new session", async () => {
    const authorizeSession = vi.fn(() => true);
    const { audit, resolveTransport } = setup({ authorizeSession });
    const failing = () => exchange({ method: "POST", url: "/x", status: 500 });
    for (let index = 0; index < 2; index += 1) {
      const ex = failing();
      run(audit, ex);
      ex.response.emit("finish");
    }
    expect(authorizeSession).toHaveBeenCalledTimes(1);
    expect(authorizeSession).toHaveBeenCalledWith(
      "sess-abc123",
      expect.objectContaining({ method: "POST" }),
    );
    expect(resolveTransport).toHaveBeenCalledTimes(1);

    authorizeSession.mockReturnValue(false);
    const denied = setup({ authorizeSession });
    const ex = failing();
    run(denied.audit, ex);
    ex.response.emit("finish");
    expect(denied.resolveTransport).not.toHaveBeenCalled();

    const throwing = setup({
      authorizeSession: () => {
        throw new Error("auth down");
      },
    });
    const ex2 = failing();
    run(throwing.audit, ex2);
    expect(() => ex2.response.emit("finish")).not.toThrow();
    expect(throwing.resolveTransport).not.toHaveBeenCalled();
  });

  it("limits new sessions per minute, only counting authorized ones, and recovers next minute", async () => {
    const { audit, resolveTransport } = setup({ maxNewSessionsPerMinute: 2 });
    const hit = (session: string) => {
      const ex = exchange({
        method: "POST",
        url: "/x",
        status: 500,
        headers: { "x-audit-session": session },
      });
      run(audit, ex);
      ex.response.emit("finish");
    };
    hit("session-aaa1");
    hit("session-bbb2");
    hit("session-ccc3");
    expect(resolveTransport).toHaveBeenCalledTimes(2);
    expect(audit.sessions).toBe(2);
    hit("session-aaa1"); // known session is never limited
    vi.setSystemTime(2_000_000 + 61_000);
    hit("session-ccc3");
    expect(resolveTransport).toHaveBeenCalledTimes(3);
  });

  it("has a safe default limit on new sessions per minute", async () => {
    const { audit, resolveTransport } = setup();
    for (let index = 0; index < 200; index += 1) {
      const ex = exchange({
        method: "POST",
        url: "/x",
        status: 500,
        headers: { "x-audit-session": `session-${index}-abc` },
      });
      run(audit, ex);
      ex.response.emit("finish");
    }
    expect(resolveTransport).toHaveBeenCalledTimes(120);
  });

  it("skips a session left out by sampleRate before asking for a transport", async () => {
    const { audit, resolveTransport } = setup({ sampleRate: 0 });
    const ex = exchange({ method: "POST", url: "/x", status: 500 });
    run(audit, ex);
    ex.response.emit("finish");
    expect(resolveTransport).not.toHaveBeenCalled();
    expect(audit.sessions).toBe(0);
  });

  it("passes a request with no session header straight through, recording nothing", async () => {
    const { audit, resolveTransport } = setup();
    const ex = exchange({ headers: {} });
    const next = run(audit, ex);
    expect(next).toHaveBeenCalledTimes(1);
    ex.response.emit("finish");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toEqual([]);
    expect(resolveTransport).not.toHaveBeenCalled();
    expect(ex.headers).toEqual({});
  });

  it("ignores a session header that is not a safe id", () => {
    const { audit } = setup();
    for (const value of ["short", "has space!!", "x".repeat(61), "../etc"]) {
      const ex = exchange({ headers: { "x-audit-session": value } });
      let seen: unknown = "unset";
      run(audit, ex, () => {
        seen = currentAuditContext();
      });
      expect(seen).toBeUndefined();
    }
  });

  it("records a write under the sibling session with only the NAMES of the body fields", async () => {
    const { audit } = setup({ resolveUserId: () => "77" });
    const ex = exchange({ body: { name: "Jane Doe", password: "hunter2" } });
    run(audit, ex);
    vi.setSystemTime(2_000_120);
    ex.response.emit("finish");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      schemaVersion: 1,
      sessionId: "sess-abc123-srv",
      source: "node",
      userId: "77",
      version: "2.0.0",
    });
    const event = sent[0]!.events[0]!;
    expect(event.kind).toBe("api");
    expect(event.text).toBe("POST /items → 200 (120 ms) · campos: name, password · req gen-1");
    expect(JSON.stringify(sent)).not.toMatch(/Jane|hunter2|token=abc/);
  });

  it("uses a valid incoming request id, replaces an invalid one, and echoes it on the response", () => {
    const { audit } = setup();
    const good = exchange({
      headers: { "x-audit-session": "sess-abc123", "x-request-id": "req.7-a" },
    });
    run(audit, good);
    expect(good.headers["x-request-id"]).toBe("req.7-a");

    const bad = exchange({
      headers: { "x-audit-session": "sess-abc123", "x-request-id": "bad id!" },
    });
    run(audit, bad);
    expect(bad.headers["x-request-id"]).toBe("gen-1");
  });

  it("does not set a header after the headers were sent, and accepts array headers", () => {
    const { audit } = setup();
    const ex = exchange({
      headers: { "x-audit-session": ["sess-abc123", "x"] },
    });
    ex.response.headersSent = true;
    run(audit, ex);
    expect(ex.headers).toEqual({});
  });

  it("records failures as errors and leaves successful reads out", async () => {
    const { audit } = setup();
    const failed = exchange({ method: "GET", url: "/boom", status: 500 });
    run(audit, failed);
    failed.response.emit("finish");
    const fine = exchange({ method: "GET", url: "/ok", status: 200 });
    run(audit, fine);
    fine.response.emit("finish");
    await vi.advanceTimersByTimeAsync(12_000);
    const events = sent.flatMap((batch) => batch.events);
    expect(events.map((e) => [e.kind, e.text.split(" (")[0]])).toEqual([
      ["error", "GET /boom → 500"],
    ]);
  });

  it("records a connection closed before the response as an error with no status", async () => {
    const { audit } = setup();
    const ex = exchange();
    ex.response.writableFinished = false;
    run(audit, ex);
    ex.response.emit("close");
    ex.response.emit("finish");
    await vi.advanceTimersByTimeAsync(12_000);
    const events = sent.flatMap((batch) => batch.events);
    expect(events).toHaveLength(1);
    expect(events[0]!.text).toContain('sem resposta "connection closed"');
  });

  it("exposes the context inside the request and lets app code record into the session", async () => {
    const { audit } = setup();
    const ex = exchange({ method: "GET", url: "/x" });
    run(audit, ex, () => {
      expect(currentAuditContext()).toMatchObject({
        sessionId: "sess-abc123",
        requestId: "gen-1",
      });
      audit.record("warn", "cache miss on a hot key");
    });
    audit.record("warn", "outside any request is ignored");
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((batch) => batch.events.map((e) => e.text));
    expect(texts).toEqual(["cache miss on a hot key"]);
  });

  it("never throws into the request, even when the transport resolver does", () => {
    const { audit } = setup({
      resolveTransport: () => {
        throw new Error("boom");
      },
    });
    const ex = exchange({ status: 500 });
    const next = run(audit, ex);
    expect(() => ex.response.emit("finish")).not.toThrow();
    expect(next).toHaveBeenCalledTimes(1);
    audit.record("info", "still fine");
  });

  it("skips the request when no transport is resolved for the session", async () => {
    const { audit } = setup({ resolveTransport: () => null });
    const ex = exchange({ status: 500 });
    run(audit, ex);
    ex.response.emit("finish");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent).toEqual([]);
    expect(audit.sessions).toBe(0);
  });

  it("applies the privacy hook to what it records", async () => {
    const { audit } = setup({
      sanitizeText: (text) => text.replace("/items", "/***"),
    });
    const ex = exchange({ status: 500 });
    run(audit, ex);
    ex.response.emit("finish");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent[0]!.events[0]!.text).toContain("POST /*** → 500");
  });
});

describe("sessions in memory", () => {
  it("keeps one recorder per client session and resolves its transport once", async () => {
    const { audit, resolveTransport } = setup();
    for (let index = 0; index < 3; index += 1) {
      const ex = exchange({ status: 500 });
      run(audit, ex);
      ex.response.emit("finish");
    }
    expect(resolveTransport).toHaveBeenCalledTimes(1);
    expect(audit.sessions).toBe(1);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent.flatMap((b) => b.events)).toHaveLength(1);
    expect(sent[0]!.events[0]!.text).toContain("(×3)");
  });

  it("finalizes and releases an idle session", async () => {
    const { audit } = setup({ idleMs: 60_000 });
    const ex = exchange({ status: 500 });
    run(audit, ex);
    ex.response.emit("finish");
    expect(audit.sessions).toBe(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(audit.sessions).toBe(0);
    expect(sent.flatMap((b) => b.events)).toHaveLength(1);
  });

  it("evicts the least recently used session beyond the cap, delivering its events", async () => {
    const { audit } = setup({ maxSessions: 2 });
    for (const id of ["sess-aaaaaa", "sess-bbbbbb", "sess-aaaaaa", "sess-cccccc"]) {
      const ex = exchange({
        status: 500,
        headers: { "x-audit-session": id },
      });
      run(audit, ex);
      ex.response.emit("finish");
    }
    expect(audit.sessions).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((batch) => batch.sessionId)).toEqual(["sess-bbbbbb-srv"]);
  });

  it("close() delivers everything and releases all sessions", async () => {
    const { audit } = setup();
    for (const id of ["sess-aaaaaa", "sess-bbbbbb"]) {
      const ex = exchange({ status: 500, headers: { "x-audit-session": id } });
      run(audit, ex);
      ex.response.emit("finish");
    }
    audit.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(audit.sessions).toBe(0);
    expect(sent.map((b) => b.sessionId).sort()).toEqual(["sess-aaaaaa-srv", "sess-bbbbbb-srv"]);
  });
});

describe("captureOutgoingFetch", () => {
  function outgoing(respond: () => Promise<Response>) {
    const original = vi.fn(async (..._args: unknown[]) => respond());
    const host = { fetch: original as unknown as typeof fetch };
    const { audit } = setup();
    const restore = audit.captureOutgoingFetch(host);
    return { audit, host, original, restore };
  }

  it("records writes and failures of calls made inside a request (host and path, no query)", async () => {
    const t = outgoing(async () => ({ status: 200 }) as Response);
    const ex = exchange({ method: "GET", url: "/x" });
    run(t.audit, ex, () => {
      void t.host.fetch("https://dep.test/things?key=secret", {
        method: "POST",
        body: JSON.stringify({ a: 1 }),
      });
    });
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((b) => b.events.map((e) => e.text));
    expect(texts).toEqual(["POST dep.test/things → 200 (0 ms) · campos: a · req gen-1"]);
    expect(JSON.stringify(sent)).not.toContain("secret");
  });

  it("reads the method from a Request object, as fetch does", async () => {
    const t = outgoing(async () => ({ status: 200 }) as Response);
    const ex = exchange({ method: "GET", url: "/x" });
    run(t.audit, ex, () => {
      void t.host.fetch(new Request("https://dep.test/things", { method: "DELETE" }));
    });
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((b) => b.events.map((e) => e.text));
    expect(texts).toEqual(["DELETE dep.test/things → 200 (0 ms) · req gen-1"]);
  });

  it("does not audit the calls its own transport makes to deliver the record", async () => {
    const host = {
      fetch: (async () => ({ status: 200 })) as unknown as typeof fetch,
    };
    const { audit } = setup({
      // A real timer runs inside the request that set it; the fake one needs to be told.
      setTimer: (callback, ms) => setTimeout(AsyncResource.bind(callback), ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      resolveTransport: () => ({
        send: async (batch) => {
          sent.push(structuredClone(batch));
          await host.fetch("https://audit.test/records", { method: "PATCH" });
          return { ok: true };
        },
      }),
    });
    audit.captureOutgoingFetch(host);
    run(audit, exchange({ method: "GET", url: "/x" }), () => {
      void host.fetch("https://dep.test/things", { method: "POST" });
    });
    await vi.advanceTimersByTimeAsync(60_000);
    const texts = sent.flatMap((b) => b.events.map((e) => e.text));
    expect(texts).toEqual(["POST dep.test/things → 200 (0 ms) · req gen-1"]);
  });

  it("masks opaque path segments of outgoing calls (and keeps them with the opt-out)", async () => {
    const t = outgoing(async () => ({ status: 200 }) as Response);
    const ex = exchange({ method: "GET", url: "/x" });
    run(t.audit, ex, () => {
      void t.host.fetch("https://dep.test/files/0123456789abcdef01234567", {
        method: "DELETE",
      });
    });
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((b) => b.events.map((e) => e.text));
    expect(texts[0]).toContain("DELETE dep.test/files/:opaque");
    expect(JSON.stringify(sent)).not.toContain("0123456789abcdef");
  });

  it("records a thrown call as a failure and rethrows the same error", async () => {
    const failure = new TypeError("connect ECONNREFUSED");
    const t = outgoing(async () => {
      throw failure;
    });
    const ex = exchange({ method: "GET", url: "/x" });
    let caught: unknown;
    await new Promise<void>((resolve) =>
      run(t.audit, ex, () => {
        t.host
          .fetch(new URL("https://dep.test/a"))
          .catch((error: unknown) => (caught = error))
          .finally(resolve);
      }),
    );
    expect(caught).toBe(failure);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent.flatMap((b) => b.events)[0]!.text).toContain(
      'GET dep.test/a → sem resposta "connect ECONNREFUSED"',
    );
  });

  it("does not touch calls made outside a request, and tolerates odd inputs", async () => {
    const t = outgoing(async () => ({ status: 500 }) as Response);
    await t.host.fetch("https://dep.test/outside");
    const ex = exchange({ method: "GET", url: "/x" });
    await new Promise<void>((resolve) =>
      run(t.audit, ex, () => {
        void Promise.all([
          t.host.fetch({ url: "https://dep.test/req" } as unknown as Request),
          t.host.fetch("not a url").catch(() => undefined),
          t.host.fetch("https://dep.test/raw", { method: "POST", body: "x=1" }),
        ]).finally(resolve);
      }),
    );
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((b) => b.events.map((e) => e.text));
    expect(texts.some((t2) => t2.includes("outside"))).toBe(false);
    expect(texts.some((t2) => t2.includes("dep.test/req → 500"))).toBe(true);
    expect(texts.some((t2) => t2.includes("dep.test/raw → 500"))).toBe(true);
  });

  it("restores the original fetch, but not over a later wrapper; no fetch means no-op", () => {
    const t = outgoing(async () => ({ status: 200 }) as Response);
    t.restore();
    expect<unknown>(t.host.fetch).toBe(t.original);

    const t2 = outgoing(async () => ({ status: 200 }) as Response);
    const later = vi.fn() as unknown as typeof fetch;
    t2.host.fetch = later;
    t2.restore();
    expect(t2.host.fetch).toBe(later);

    const { audit } = setup();
    expect(audit.captureOutgoingFetch({} as { fetch: typeof fetch })()).toBeUndefined();
  });
});
