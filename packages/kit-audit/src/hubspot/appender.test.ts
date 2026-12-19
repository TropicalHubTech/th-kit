import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import {
  AUDIT_NAME_TIMEOUT_MS,
  DEFAULT_FORMAT_PROFILE as profile,
  MAX_PENDING_PER_OBJECT,
  createHubspotAuditAppender,
  createHubspotClient,
  decodeAuditValue,
  defaultEnvironmentLabel,
  parseAuditLog,
  type AuditSession,
  type HubspotAuditAppenderConfig,
  type HubspotRequestOptions,
} from "./index.ts";

const T0 = Date.UTC(2026, 9, 16, 17, 2, 31);

afterEach(() => {
  vi.useRealTimers();
});

function body(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: "sess-aaaa1111",
    sentAt: T0,
    openedAt: T0,
    userId: "51960450",
    version: "1.19.0",
    screen: "1366x650",
    events: [{ n: 1, at: T0, kind: "open", text: "opened the screen" }],
    ...overrides,
  };
}

function edit(n: number, text = `event ${n}`) {
  return { n, at: T0 + n, kind: "edit", text };
}

type Call = {
  method: string;
  path: string;
  data: unknown;
  options: HubspotRequestOptions | undefined;
};

/** Fake HubSpot: keeps the property per object and records every call. */
function fakeHubspot({
  delayMs = 0,
  failGet = null,
  valueShape = "plain",
  property = "auditoria",
}: {
  delayMs?: number;
  failGet?: Error | null;
  valueShape?: "plain" | "object";
  property?: string;
} = {}) {
  const store = new Map<string, string>();
  const calls: Call[] = [];
  const request = vi.fn(
    async (method: string, path: string, data?: unknown, options?: HubspotRequestOptions) => {
      const id = decodeURIComponent(path.match(/objects\/[^/]+\/([^?]+)/)![1]!);
      calls.push({ method, path, data, options });
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (method === "get") {
        if (failGet) throw failGet;
        const value = store.get(id);
        const properties =
          value === undefined ? {} : { [property]: valueShape === "object" ? { value } : value };
        return { id, properties };
      }
      const written = data as { properties: Record<string, string> };
      store.set(id, written.properties[property]!);
      return { id };
    },
  );
  return { request, store, calls };
}

function appender(
  hub: ReturnType<typeof fakeHubspot>,
  options: Partial<HubspotAuditAppenderConfig> = {},
) {
  return createHubspotAuditAppender({
    request: hub.request,
    now: () => T0 + 1000,
    nodeEnv: "development",
    ...options,
  });
}

function sessionsOf(hub: ReturnType<typeof fakeHubspot>, id = "111") {
  return parseAuditLog(decodeAuditValue(hub.store.get(id), profile), profile).items.filter(
    (item): item is AuditSession => item.type === "session",
  );
}

function writtenKeys(call: Call | undefined): string[] {
  const data = call?.data as { properties: object } | undefined;
  return Object.keys(data?.properties ?? {});
}

function upstream(status: number) {
  return Object.assign(new Error(`HubSpot ${status}`), { status });
}

describe("defaultEnvironmentLabel", () => {
  it("is production only with the production environment", () => {
    expect(defaultEnvironmentLabel("production")).toBe("produção");
    expect(defaultEnvironmentLabel(" production ")).toBe("produção");
    expect(defaultEnvironmentLabel("development")).toBe("homologação");
    expect(defaultEnvironmentLabel(undefined)).toBe("homologação");
  });
});

describe("createHubspotAuditAppender", () => {
  it("reads, merges and writes only the audit property, with a deadline and no 429 wait", async () => {
    const hub = fakeHubspot();
    const out = await appender(hub).append("111", body());
    expect(out).toMatchObject({ stored: 1, duplicate: false });
    const [read, write] = hub.calls;
    expect(read?.method).toBe("get");
    expect(read?.path).toBe("/crm/v3/objects/deals/111?properties=auditoria&archived=false");
    expect(write?.method).toBe("patch");
    expect(write?.path).toBe("/crm/v3/objects/deals/111");
    expect(writtenKeys(write)).toEqual(["auditoria"]);
    expect(read?.options).toEqual({ timeoutMs: 15_000, retryOn429: false });
    expect(write?.options).toEqual({ timeoutMs: 15_000, retryOn429: false });
    expect(sessionsOf(hub)[0]?.id).toBe("sess-aaaa1111");
  });

  it("uses another object type and property when configured", async () => {
    const hub = fakeHubspot({ property: "audit_log" });
    await appender(hub, {
      objectType: "contacts",
      property: "audit_log",
    }).append("5", body());
    expect(hub.calls[0]?.path).toBe(
      "/crm/v3/objects/contacts/5?properties=audit_log&archived=false",
    );
    expect(writtenKeys(hub.calls[1])).toEqual(["audit_log"]);
  });

  it("refuses a property that is on the neverWrite list", () => {
    const hub = fakeHubspot();
    expect(() =>
      appender(hub, {
        property: "changed_by",
        neverWrite: ["changed_by", "changed_at"],
      }),
    ).toThrow("neverWrite");
    expect(() => appender(hub, { neverWrite: ["changed_by"] })).not.toThrow();
  });

  it("accepts the property in the {value} shape", async () => {
    const hub = fakeHubspot({ valueShape: "object" });
    const a = appender(hub);
    await a.append("111", body());
    await a.append("111", body({ events: [edit(2, "two")] }));
    expect(sessionsOf(hub)[0]?.lines).toHaveLength(2);
  });

  it("simultaneous batches of one object run one at a time and none is lost", async () => {
    const hub = fakeHubspot({ delayMs: 5 });
    const a = appender(hub);
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        a.append("111", body({ events: [edit(index + 1, `event ${index}`)] })),
      ),
    );
    const lines = sessionsOf(hub)[0]?.lines ?? [];
    expect(lines.map((line) => line.split(/\s+/).at(-1))).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
    ]);
  });

  it("two tabs (two sessions) of the same object do not overwrite each other", async () => {
    const hub = fakeHubspot({ delayMs: 5 });
    const a = appender(hub);
    await Promise.all([
      a.append("111", body({ sessionId: "sess-aaaa1111" })),
      a.append("111", body({ sessionId: "sess-bbbb2222" })),
    ]);
    expect(
      sessionsOf(hub)
        .map((item) => item.id)
        .sort(),
    ).toEqual(["sess-aaaa1111", "sess-bbbb2222"]);
  });

  it("different objects do not wait for each other", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    const request = vi.fn(async (method: string, path: string) => {
      const id = path.match(/objects\/deals\/(\d+)/)![1]!;
      if (method === "get") {
        if (id === "111") await gate;
        return { properties: {} };
      }
      order.push(id);
      return { id };
    });
    const a = createHubspotAuditAppender({
      request,
      now: () => T0,
      nodeEnv: "development",
    });
    const slow = a.append("111", body());
    await a.append("222", body());
    expect(order).toEqual(["222"]);
    release();
    await slow;
    expect(order).toEqual(["222", "111"]);
  });

  it("the queue goes on after a failure", async () => {
    const hub = fakeHubspot({ failGet: upstream(500) });
    await expect(appender(hub).append("111", body())).rejects.toMatchObject({
      status: 503,
    });
    const ok = fakeHubspot();
    await expect(appender(ok).append("111", body())).resolves.toMatchObject({
      stored: 1,
    });
  });

  it("a failure in the middle of the queue does not stop the next batch", async () => {
    const hub = fakeHubspot({ delayMs: 2 });
    let failures = 1;
    const original = hub.request.getMockImplementation()!;
    hub.request.mockImplementation(async (...args) => {
      if (args[0] === "get" && failures > 0) {
        failures -= 1;
        throw upstream(500);
      }
      return original(...args);
    });
    const a = appender(hub);
    const results = await Promise.allSettled([
      a.append("111", body({ events: [edit(1)] })),
      a.append("111", body({ events: [edit(2)] })),
    ]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "fulfilled"]);
  });

  it("writes nothing when the read failed: never overwrites blindly", async () => {
    const hub = fakeHubspot({ failGet: upstream(500) });
    await expect(appender(hub).append("111", body())).rejects.toThrow("HubSpot 500");
    expect(hub.calls.every((call) => call.method === "get")).toBe(true);
    expect(hub.store.size).toBe(0);
  });

  it("does not write again for a resent batch", async () => {
    const hub = fakeHubspot();
    const a = appender(hub);
    await a.append("111", body());
    const patches = hub.calls.filter((call) => call.method === "patch").length;
    await expect(a.append("111", body())).resolves.toEqual({
      stored: 0,
      duplicate: true,
    });
    expect(hub.calls.filter((call) => call.method === "patch")).toHaveLength(patches);
  });

  it("rejects an invalid body (400) and a bad object id (400) before any call", async () => {
    const hub = fakeHubspot();
    await expect(appender(hub).append("111", { sessionId: "x" })).rejects.toMatchObject({
      status: 400,
      code: "AUDIT_INVALID_REQUEST",
    });
    await expect(appender(hub).append("111", null)).rejects.toMatchObject({
      status: 400,
    });
    for (const id of ["  ", "abc", "1/2", "../1", "1".repeat(21), "12?x=1", undefined]) {
      await expect(appender(hub).append(id, body())).rejects.toMatchObject({
        status: 400,
        code: "AUDIT_INVALID_REQUEST",
      });
    }
    expect(hub.calls).toEqual([]);
  });

  it("a missing token is a 500 AUDIT_NOT_CONFIGURED, not a retryable error", async () => {
    const fetchSpy = vi.fn();
    const client = createHubspotClient({
      token: "",
      fetch: fetchSpy as unknown as typeof fetch,
    });
    const a = createHubspotAuditAppender({
      request: client.request,
      now: () => T0,
    });
    await expect(a.append("111", body())).rejects.toMatchObject({
      status: 500,
      code: "AUDIT_NOT_CONFIGURED",
      message: "HubSpot API token is not configured",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("maps HubSpot failures to what the screen should do", async () => {
    const cases: Array<[number | undefined, number, string]> = [
      [404, 404, "AUDIT_DEAL_NOT_FOUND"],
      [429, 429, "AUDIT_NOT_SAVED"],
      [500, 503, "AUDIT_NOT_SAVED"],
      [503, 503, "AUDIT_NOT_SAVED"],
      [undefined, 503, "AUDIT_NOT_SAVED"],
      [400, 502, "AUDIT_NOT_SAVED"],
      [401, 502, "AUDIT_NOT_SAVED"],
      [403, 502, "AUDIT_NOT_SAVED"],
    ];
    for (const [from, status, code] of cases) {
      const hub = fakeHubspot({
        failGet: from ? upstream(from) : new Error("socket hang up"),
      });
      const error = await appender(hub)
        .append("111", body())
        .catch((e: unknown) => e);
      expect(error).toMatchObject({ status, code });
      expect((error as { upstreamStatus?: number }).upstreamStatus).toBe(from);
    }
  });

  it("a failure on the write (patch) is mapped the same way", async () => {
    const hub = fakeHubspot();
    hub.request.mockImplementationOnce((async () => ({
      properties: {},
    })) as never);
    hub.request.mockImplementationOnce((async () => {
      throw upstream(429);
    }) as never);
    await expect(appender(hub).append("111", body())).rejects.toMatchObject({
      status: 429,
      code: "AUDIT_NOT_SAVED",
      upstreamStatus: 429,
    });
  });

  it("refuses a flood: past the cap the screen is told to wait", async () => {
    const hub = fakeHubspot({ delayMs: 10 });
    const a = appender(hub);
    const runs = Array.from({ length: MAX_PENDING_PER_OBJECT + 5 }, (_, index) =>
      a.append("111", body({ events: [edit(index + 1)] })).then(
        () => "ok",
        (error: { code: string; status: number }) => `${error.status} ${error.code}`,
      ),
    );
    const results = await Promise.all(runs);
    expect(results.filter((r) => r === "429 AUDIT_BUSY")).toHaveLength(5);
    expect(results.filter((r) => r === "ok")).toHaveLength(MAX_PENDING_PER_OBJECT);
    // The counter is released: a new batch is accepted afterwards.
    await expect(a.append("111", body({ events: [edit(99)] }))).resolves.toMatchObject({
      stored: 1,
    });
  });

  it("in production the name comes only from the resolver; elsewhere the sent name is used", async () => {
    const resolveUserName = vi.fn(async () => "Resolved Name");
    const prod = fakeHubspot();
    await appender(prod, { nodeEnv: "production", resolveUserName }).append(
      "111",
      body({ userName: "Fake" }),
    );
    expect(sessionsOf(prod)[0]).toMatchObject({
      userName: "Resolved Name",
      env: "produção",
    });

    const dev = fakeHubspot();
    await appender(dev, { resolveUserName }).append("111", body({ userName: "Bia" }));
    expect(sessionsOf(dev)[0]).toMatchObject({
      userName: "Bia",
      env: "homologação",
    });
    expect(resolveUserName).toHaveBeenCalledTimes(1);
  });

  it("resolves the name outside production when the screen sent none, and cleans it", async () => {
    const hub = fakeHubspot();
    const resolveUserName = vi.fn(async () => " Bia · (Souza)  ".repeat(10));
    await appender(hub, { resolveUserName }).append("111", body());
    expect(resolveUserName).toHaveBeenCalledWith("51960450");
    const name = sessionsOf(hub)[0]?.userName ?? "";
    expect(name.length).toBeLessThanOrEqual(60);
    expect(name).not.toMatch(/[·()]/);
  });

  it("does not look the name up without a user id", async () => {
    const hub = fakeHubspot();
    const resolveUserName = vi.fn(async () => "x");
    await appender(hub, { resolveUserName }).append("111", body({ userId: "" }));
    expect(resolveUserName).not.toHaveBeenCalled();
  });

  it("uses a custom environment label function", async () => {
    const hub = fakeHubspot();
    await appender(hub, {
      nodeEnv: "production",
      environmentLabel: (nodeEnv) => `env:${nodeEnv}`,
    }).append("111", body());
    expect(sessionsOf(hub)[0]?.env).toBe("env:production");
  });

  it("a failure to resolve the name does not break the audit", async () => {
    const hub = fakeHubspot();
    const resolveUserName = async (): Promise<string> => {
      throw new Error("429");
    };
    await expect(appender(hub, { resolveUserName }).append("111", body())).resolves.toMatchObject({
      stored: 1,
    });
    expect(sessionsOf(hub)[0]?.userId).toBe("51960450");
  });

  it("a name lookup that never resolves does not hold the batch", async () => {
    vi.useFakeTimers();
    const hub = fakeHubspot();
    const pending = appender(hub, {
      resolveUserName: () => new Promise<string>(() => undefined),
    }).append("111", body());
    await vi.advanceTimersByTimeAsync(AUDIT_NAME_TIMEOUT_MS + 100);
    await expect(pending).resolves.toMatchObject({ stored: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("compresses and prunes by itself as the record grows, keeping the first session", async () => {
    const hub = fakeHubspot();
    const a = appender(hub);
    for (let index = 0; index < 30; index += 1) {
      const events = Array.from({ length: 80 }, (_, i) => ({
        n: i + 1,
        at: T0 + i,
        kind: "edit",
        text: `${(index * 7919 + i * 104729).toString(36)}${"q".repeat(60)}${((index + 1) * (i + 3) * 2654435761).toString(36)}`,
      }));
      await a.append("111", body({ sessionId: `sess-${String(index).padStart(8, "0")}`, events }));
      expect(hub.store.get("111")?.length).toBeLessThanOrEqual(60_000);
    }
    expect(decodeAuditValue(hub.store.get("111"), profile)).toContain("sess-00000000");
  });

  it("the session that just received the batch survives pruning", async () => {
    const hub = fakeHubspot();
    const a = appender(hub);
    for (let index = 0; index < 20; index += 1) {
      await a.append(
        "111",
        body({
          sessionId: `sess-${String(index).padStart(8, "0")}`,
          events: Array.from({ length: 80 }, (_, i) => ({
            n: i + 1,
            at: T0 + i,
            kind: "edit",
            text: `${((index + 1) * (i + 7) * 2654435761).toString(36)}${((index + 3) * (i + 11) * 40503).toString(36)}${"z".repeat(50)}`,
          })),
        }),
      );
    }
    // A middle session receives one more batch.
    await a.append("111", body({ sessionId: "sess-00000010", events: [edit(81, "late")] }));
    expect(sessionsOf(hub).map((item) => item.id)).toContain("sess-00000010");
  });

  it('"0123" and "123" share one queue and one cap', async () => {
    const hub = fakeHubspot({ delayMs: 5 });
    const a = appender(hub);
    await Promise.all([
      a.append("0123", body({ events: [edit(1)] })),
      a.append("123", body({ events: [edit(2)] })),
    ]);
    expect(sessionsOf(hub, "123")[0]?.lines).toHaveLength(2);
    expect(hub.store.has("0123")).toBe(false);
  });

  it("an internal failure is a 500 AUDIT_INTERNAL, not a retryable 503", async () => {
    const request = vi.fn(async () => ({ properties: {} }));
    let calls = 0;
    // The first clock read is the batch normalization; the second is the merge.
    const now = (): number => {
      calls += 1;
      if (calls > 1) throw new Error("boom");
      return T0;
    };
    const a = createHubspotAuditAppender({
      request,
      now,
      nodeEnv: "development",
    });
    const error = await a.append("111", body()).catch((e: unknown) => e);
    expect(error).toMatchObject({
      status: 500,
      code: "AUDIT_INTERNAL",
      message: "boom",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("a record that does not fit is AUDIT_INTERNAL and nothing is written", async () => {
    const hub = fakeHubspot();
    const tiny = {
      ...profile,
      storedBudget: 5,
    };
    const error = await appender(hub, { profile: tiny })
      .append("111", body())
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 500, code: "AUDIT_INTERNAL" });
    expect(hub.calls.every((call) => call.method === "get")).toBe(true);
  });

  it("a gzip value that does not decode is never overwritten: AUDIT_INTERNAL and nothing is written", async () => {
    const hub = fakeHubspot();
    hub.store.set("111", `${profile.compressedPrefix}not-gzip`);
    const error = await appender(hub)
      .append("111", body())
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 500, code: "AUDIT_INTERNAL" });
    expect(hub.calls.every((call) => call.method === "get")).toBe(true);
    expect(hub.store.get("111")).toBe(`${profile.compressedPrefix}not-gzip`);
  });

  it("passes the hooks through with the object id", async () => {
    const hub = fakeHubspot();
    const onNearLimit = vi.fn();
    const onPrune = vi.fn();
    const small = { ...profile, storedBudget: 300 };
    await appender(hub, { profile: small, onNearLimit, onPrune }).append(
      "0042",
      body({
        events: Array.from({ length: 3 }, (_, i) => ({
          n: i + 1,
          at: T0 + i,
          kind: "edit",
          text: `event ${"x".repeat(40)} ${i}`,
        })),
      }),
    );
    expect(onNearLimit.mock.calls[0]?.[0]).toMatchObject({ objectId: "42" });
    expect(onPrune).not.toHaveBeenCalled();
  });
  it("calls onPrune with the object id when the record had to shrink", async () => {
    const hub = fakeHubspot();
    const onPrune = vi.fn();
    const small = { ...profile, storedBudget: 1500 };
    const events = Array.from({ length: 60 }, (_, i) => ({
      n: i + 1,
      at: T0 + i,
      kind: "edit",
      text: `event ${i} ${createHash("sha256").update(String(i)).digest("hex").repeat(2)}`,
    }));
    await appender(hub, { profile: small, onPrune }).append("0042", body({ events }));
    expect(onPrune).toHaveBeenCalledTimes(1);
    expect(onPrune.mock.calls[0]?.[0]).toMatchObject({
      objectId: "42",
      sessionId: "sess-aaaa1111",
    });
  });

  it("treats a missing or empty object answer as an empty record", async () => {
    for (const answer of [undefined, {}, { properties: {} }, { properties: { auditoria: null } }]) {
      const hub = fakeHubspot();
      hub.request.mockImplementationOnce((async () => answer) as never);
      await expect(appender(hub).append("111", body())).resolves.toMatchObject({
        stored: 1,
      });
    }
  });

  it("maps a rejection without any detail to a retryable 503", async () => {
    for (const rejection of [undefined, null]) {
      const hub = fakeHubspot();
      hub.request.mockImplementationOnce((async () => {
        throw rejection;
      }) as never);
      await expect(appender(hub).append("111", body())).rejects.toMatchObject({
        status: 503,
        code: "AUDIT_NOT_SAVED",
      });
    }
  });

  it("says what went wrong in plain words for the cases the screen sees", async () => {
    const hub = fakeHubspot();
    await expect(appender(hub).append("abc", body())).rejects.toMatchObject({
      message: "dealId must be numeric",
    });
    const notFound = fakeHubspot({ failGet: upstream(404) });
    await expect(appender(notFound).append("111", body())).rejects.toMatchObject({
      message: "deal not found",
    });
    const limited = fakeHubspot({ failGet: upstream(429) });
    await expect(appender(limited).append("111", body())).rejects.toMatchObject({
      message: "HubSpot 429",
    });
    const down = fakeHubspot({ failGet: upstream(503) });
    await expect(appender(down).append("111", body())).rejects.toMatchObject({
      message: "HubSpot 503",
    });
    const refused = fakeHubspot({ failGet: upstream(403) });
    await expect(appender(refused).append("111", body())).rejects.toMatchObject({
      message: "HubSpot 403",
    });
  });

  it("trims the object id and drops leading zeros before using it", async () => {
    const hub = fakeHubspot();
    await appender(hub).append(" 0042 ", body());
    expect(hub.calls[0]?.path).toContain("/42?");
    await expect(appender(hub).append("0", body())).resolves.toBeDefined();
    expect(hub.calls.some((call) => call.path.includes("/objects/deals/0?"))).toBe(true);
  });

  it("treats the environment as production even with spaces around it", async () => {
    const hub = fakeHubspot();
    await appender(hub, { nodeEnv: " production " }).append("111", body({ userName: "Fake" }));
    expect(sessionsOf(hub)[0]).toMatchObject({ userName: "", env: "produção" });
  });

  it("cleans the resolved name of separators and caps it at 60 characters", async () => {
    const hub = fakeHubspot();
    await appender(hub, {
      resolveUserName: async () => `Bia · (Maria)\n${"x".repeat(80)}`,
    }).append("111", body());
    const name = sessionsOf(hub)[0]!.userName;
    expect(name.startsWith("Bia Maria x")).toBe(true);
    expect(name).toHaveLength(60);
  });

  it("gives up waiting for the name after the timeout and goes on without it", async () => {
    vi.useFakeTimers();
    const hub = fakeHubspot();
    const done = appender(hub, {
      resolveUserName: () => new Promise<string>(() => undefined),
    }).append("111", body());
    await vi.advanceTimersByTimeAsync(AUDIT_NAME_TIMEOUT_MS + 1);
    await done;
    expect(sessionsOf(hub)[0]!.userName).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("frees the cap once the batches are done", async () => {
    const hub = fakeHubspot();
    const a = appender(hub);
    for (let round = 0; round < MAX_PENDING_PER_OBJECT * 2; round += 1) {
      await a.append("111", body({ events: [edit(round + 1)] }));
    }
    expect(sessionsOf(hub)[0]!.seq).toBe(MAX_PENDING_PER_OBJECT * 2);
  });
});
