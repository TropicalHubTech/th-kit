import "../test-kit/solid-client.ts";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditBatch } from "../core/index.ts";
import type { BrowserAudit } from "../browser/index.ts";
import type { Accessor } from "solid-js";

// Imported after the client build is in place.
const { createRoot } = await import("solid-js");
const { AuditProvider, useAudit } = await import("./audit-provider.ts");
const { createAudit } = await import("./create-audit.ts");

let batches: AuditBatch[];
const options = {
  objectId: () => "1",
  userId: () => "u1",
  version: "1.0.0",
  transport: () => ({
    send: async (batch: AuditBatch) => {
      batches.push(structuredClone(batch));
      return { ok: true as const };
    },
  }),
  captures: { fetch: false, xhr: false, navigation: false },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {});
  vi.stubGlobal("innerWidth", 100);
  vi.stubGlobal("innerHeight", 50);
  batches = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("reaching the running audit", () => {
  it("onReady and the returned accessor hand over the instance of the open session", async () => {
    let ready: BrowserAudit | undefined;
    let accessor!: Accessor<BrowserAudit | undefined>;
    const dispose = createRoot((disposeRoot) => {
      accessor = createAudit({
        ...options,
        onReady: (audit) => (ready = audit),
      });
      return disposeRoot;
    });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(ready).toBeDefined();
    expect(accessor()).toBe(ready);
    expect(batches[0]!.sessionId).toBe(ready!.sessionId);
    dispose();
    expect(accessor()).toBeUndefined();
  });

  it("a throwing onReady never breaks the audit", async () => {
    const dispose = createRoot((disposeRoot) => {
      createAudit({
        ...options,
        onReady: () => {
          throw new Error("host bug");
        },
      });
      return disposeRoot;
    });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(batches).toHaveLength(1);
    dispose();
  });

  it("useAudit inside the provider returns the same instance; outside it never throws and warns once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(useAudit()()).toBeUndefined();
    expect(useAudit()()).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    let seen: Accessor<BrowserAudit | undefined> | undefined;
    const dispose = createRoot((disposeRoot) => {
      AuditProvider({
        ...options,
        get children() {
          seen = useAudit();
          return undefined as never;
        },
      });
      return disposeRoot;
    });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(seen?.()?.sessionId).toBe(batches[0]!.sessionId);
    dispose();
  });
});
