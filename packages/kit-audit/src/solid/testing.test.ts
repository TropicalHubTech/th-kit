import "../test-kit/solid-client.ts";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { BrowserAudit } from "../browser/index.ts";
import type { Accessor } from "solid-js";

// Imported after the client build is in place.
const { createRoot } = await import("solid-js");
const { useAudit } = await import("./audit-provider.ts");
const { createTestAudit } = await import("./testing.ts");

beforeEach(() => {
  vi.stubGlobal("window", {});
  vi.stubGlobal("innerWidth", 100);
  vi.stubGlobal("innerHeight", 50);
});
afterEach(() => vi.unstubAllGlobals());

describe("createTestAudit (Solid)", () => {
  it("makes useAudit() work below the test provider and exposes what it recorded", async () => {
    const test = createTestAudit({ objectId: "order-7" });
    let seen: Accessor<BrowserAudit | undefined> | undefined;
    const dispose = createRoot((disposeRoot) => {
      test.AuditProvider({
        get children() {
          seen = useAudit();
          return undefined;
        },
      });
      return disposeRoot;
    });
    await test.flush();
    expect(test.audit()).toBeDefined();
    test.audit()?.record("click", "Salvar");
    await test.flush();
    expect(test.last()?.text).toBe("Salvar");
    expect(test.sessions()).toHaveLength(1);
    expect(seen?.()).toBe(test.audit());
    dispose();
  });
});
