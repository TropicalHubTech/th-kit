import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { auditActive, installAuditSink, recordAudit } from "./bus.ts";

describe("audit bus", () => {
  // Without a recorder (server, tests, screen without a deal) nothing happens.
  it("does nothing and reports inactive when no sink is installed", () => {
    expect(auditActive()).toBe(false);
    expect(() => recordAudit("info", "x")).not.toThrow();
  });

  it("forwards kind, text and time to the installed sink", () => {
    const sink = vi.fn();
    const uninstall = installAuditSink(sink);
    expect(auditActive()).toBe(true);
    recordAudit("click", "clicou", 123);
    expect(sink).toHaveBeenCalledWith("click", "clicou", 123);
    uninstall();
    expect(auditActive()).toBe(false);
    recordAudit("click", "depois");
    expect(sink).toHaveBeenCalledTimes(1);
  });

  // Auditing must never break what the seller is doing.
  it("swallows errors thrown by the sink", () => {
    const uninstall = installAuditSink(() => {
      throw new Error("boom");
    });
    expect(() => recordAudit("error", "x")).not.toThrow();
    uninstall();
  });

  // A late cleanup from an old session must not remove the new session's sink.
  it("only removes the sink that the returned function installed", () => {
    const first = vi.fn();
    const second = vi.fn();
    const uninstallFirst = installAuditSink(first);
    const uninstallSecond = installAuditSink(second);
    uninstallFirst();
    expect(auditActive()).toBe(true);
    recordAudit("info", "y");
    expect(second).toHaveBeenCalledWith("info", "y", undefined);
    expect(first).not.toHaveBeenCalled();
    uninstallSecond();
    expect(auditActive()).toBe(false);
  });
});
