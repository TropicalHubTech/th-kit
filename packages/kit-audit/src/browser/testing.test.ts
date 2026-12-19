import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { createTestAudit } from "./testing.ts";

describe("createTestAudit (browser)", () => {
  it("delivers recorded lines to memory, readable by kind, without a network", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const test = createTestAudit();
    test.audit.record("click", "Salvar");
    test.audit.record("error", "Falhou");
    await test.flush();
    expect(test.lines()).toContain("Salvar");
    expect(test.findByKind("error").map((r) => r.text)).toEqual(["Falhou"]);
    expect(test.last()?.text).toBe("Falhou");
    expect(test.last("click")?.text).toBe("Salvar");
    expect(test.sessions()).toEqual([test.audit.sessionId]);
    expect(test.records.every((r) => r.sessionId === test.audit.sessionId)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    test.audit.stop();
  });

  it("last() skips the automatic opening line and clear() forgets delivered lines only", async () => {
    const test = createTestAudit();
    test.audit.record("click", "A");
    await test.flush();
    expect(test.findByKind("open")).toHaveLength(1);
    expect(test.last()?.text).toBe("A");
    test.clear();
    expect(test.records).toEqual([]);
    test.audit.record("click", "B");
    await test.flush();
    expect(test.lines()).toEqual(["B"]);
    test.audit.stop();
  });

  it("does not use real timers: the fake clock owns the flush schedule", async () => {
    const test = createTestAudit();
    test.audit.record("click", "late");
    expect(test.lines()).toEqual([]);
    await test.clock.advance(12_000);
    expect(test.lines()).toContain("late");
    test.audit.stop();
  });
});
