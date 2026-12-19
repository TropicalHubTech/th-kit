import { afterEach, describe, expect, it } from "bun:test";
import { installAuditSink, type AuditKind } from "../core/index.ts";
import { auditedFallback } from "./error-boundary.ts";

let uninstall: (() => void) | undefined;
afterEach(() => uninstall?.());

function capture() {
  const records: Array<[AuditKind, string]> = [];
  uninstall = installAuditSink((kind, text) => records.push([kind, text]));
  return records;
}

describe("auditedFallback", () => {
  it("records an error with the component name and still returns the fallback", () => {
    const records = capture();
    const reset = () => undefined;
    const fallback = auditedFallback("OrderForm", (_error, retry) => ({
      retry,
    }));
    const shown = fallback(new Error("Cannot read x"), reset);
    expect(shown).toEqual({ retry: reset });
    expect(records).toEqual([["error", "erro no componente OrderForm: Cannot read x"]]);
  });

  it("redacts personal data in the message before cutting it", () => {
    const records = capture();
    auditedFallback("Card", () => null)(
      `${"x".repeat(180)} maria.silva@example.com`,
      () => undefined,
    );
    expect(records[0]![1]).not.toContain("maria");
  });

  it("works with no sink installed and never hides the fallback result", () => {
    expect(auditedFallback("C", () => "shown")(new Error("x"), () => undefined)).toBe("shown");
  });
});
