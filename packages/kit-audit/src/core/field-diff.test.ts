import { describe, expect, it } from "bun:test";
import { describeLine, describePresence, diffFields } from "./field-diff.ts";
import { ptBR } from "./locale/pt-br.ts";

const base = { locale: ptBR };

describe("diffFields", () => {
  it("lists only what changed, with human labels and formatted values", () => {
    const changes = diffFields(
      { qty: 1, note: "", same: "x" },
      { qty: 2.5, note: "hi", same: "x" },
      { ...base, fieldLabels: { qty: "quantity" } },
    );
    expect(changes).toEqual([
      { key: "qty", label: "quantity", before: "1", after: "2,5" },
      { key: "note", label: "note", before: "vazio", after: '"hi"' },
    ]);
  });

  it("treats empty variants and numerically equal values as unchanged", () => {
    expect(
      diffFields({ a: undefined, b: null, c: 0.1 + 0.2 }, { a: "", b: undefined, c: 0.3 }, base),
    ).toEqual([]);
  });

  it("ignores nested objects and undefined patches of unknown keys", () => {
    expect(diffFields({ a: 1 }, { nested: { x: 1 }, ghost: undefined }, base)).toEqual([]);
  });

  it("reports a field cleared with undefined when it existed", () => {
    expect(diffFields({ a: "x" }, { a: undefined }, base)).toEqual([
      { key: "a", label: "a", before: '"x"', after: "vazio" },
    ]);
  });

  it("skips derived fields only when asked to", () => {
    const derived = /^margin/;
    const patch = { marginPct: 3, qty: 2 };
    const before = { marginPct: 1, qty: 1 };
    expect(diffFields(before, patch, { ...base, derivedField: derived })).toHaveLength(2);
    expect(
      diffFields(before, patch, {
        ...base,
        derivedField: derived,
        skipDerived: true,
      }).map((change) => change.key),
    ).toEqual(["qty"]);
  });

  it("never records the value of personal data, only filled or empty", () => {
    const changes = diffFields(
      { email: "", phone: "555" },
      { email: "a@b.co", phone: "" },
      { ...base, redact: true },
    );
    expect(changes.map(({ before, after }) => [before, after])).toEqual([
      ["vazio", "preenchido"],
      ["preenchido", "vazio"],
    ]);
    expect(JSON.stringify(changes)).not.toContain("a@b.co");
    expect(JSON.stringify(changes)).not.toContain("555");
  });
});

describe("describePresence and describeLine", () => {
  it("says filled for anything non-empty, including false and zero", () => {
    expect(describePresence("x", ptBR)).toBe("preenchido");
    expect(describePresence(0, ptBR)).toBe("preenchido");
    expect(describePresence(false, ptBR)).toBe("preenchido");
    expect(describePresence("", ptBR)).toBe("vazio");
  });

  it("names a line by position and code, cutting long codes", () => {
    expect(describeLine({ code: "100234" }, 2, ptBR)).toBe("linha 3 (cód 100234)");
    expect(describeLine({ sku: "A-7" }, 0, ptBR, undefined, { code: "sku" })).toBe(
      "linha 1 (cód A-7)",
    );
    expect(describeLine({ sku: "A-7" }, 0, ptBR)).toBe("linha 1");
    expect(describeLine({}, -1, ptBR)).toBe("linha");
    expect(describeLine({ code: "x".repeat(40) }, 0, ptBR)).toContain("…");
  });
});
