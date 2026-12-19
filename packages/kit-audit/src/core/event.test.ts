import { describe, expect, it } from "bun:test";
import { AUDIT_LIMITS, formatAuditValue, clipAuditText } from "./event.ts";
import { ptBR } from "./locale/pt-br.ts";

describe("clipAuditText", () => {
  // The log is one line per event: control characters and line breaks must not
  // split or corrupt a row when the API stores it.
  it("collapses whitespace, control characters and unicode line separators into single spaces", () => {
    expect(clipAuditText("  a\t\tb\nc\u0000d\u007fe\u0085f g h  ")).toBe("a b c d e f g h");
  });

  it("keeps text at or under the limit untouched", () => {
    expect(clipAuditText("abcde", 5)).toBe("abcde");
  });

  it("cuts longer text to the limit, ending with an ellipsis", () => {
    expect(clipAuditText("abcdef", 5)).toBe("abcd…");
  });

  it("uses the event text limit by default", () => {
    const out = clipAuditText("x".repeat(AUDIT_LIMITS.textCharacters + 50));
    expect(out).toHaveLength(AUDIT_LIMITS.textCharacters);
    expect(out.endsWith("…")).toBe(true);
  });

  it("never produces a negative slice for a zero limit", () => {
    expect(clipAuditText("abc", 0)).toBe("…");
  });

  it("treats null and undefined as empty text and stringifies other values", () => {
    expect(clipAuditText(null)).toBe("");
    expect(clipAuditText(undefined)).toBe("");
    expect(clipAuditText(42)).toBe("42");
  });
});

describe("formatAuditValue", () => {
  // "empty" and "0" are opposite answers for whoever reads the log.
  it('shows absent and empty values as "vazio" but keeps zero', () => {
    expect(formatAuditValue(undefined, ptBR)).toBe("vazio");
    expect(formatAuditValue(null, ptBR)).toBe("vazio");
    expect(formatAuditValue("", ptBR)).toBe("vazio");
    expect(formatAuditValue(0, ptBR)).toBe("0");
  });

  it("writes booleans in Portuguese", () => {
    expect(formatAuditValue(true, ptBR)).toBe("sim");
    expect(formatAuditValue(false, ptBR)).toBe("não");
  });

  it("writes numbers with a decimal comma and flags non-finite ones", () => {
    expect(formatAuditValue(12.5, ptBR)).toBe("12,5");
    expect(formatAuditValue(7, ptBR)).toBe("7");
    expect(formatAuditValue(Number.NaN, ptBR)).toBe("inválido");
    expect(formatAuditValue(Infinity, ptBR)).toBe("inválido");
  });

  it("quotes text and clips it to the given size", () => {
    expect(formatAuditValue("ab\ncd", ptBR)).toBe('"ab cd"');
    expect(formatAuditValue("abcdefgh", ptBR, 4)).toBe('"abc…"');
  });
});
