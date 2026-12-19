import { afterEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditKind } from "./event.ts";
import { ptBR } from "./locale/pt-br.ts";
import {
  activeMutationAuditor,
  createMutationAuditor,
  installMutationAuditor,
} from "./mutation-auditor.ts";

type Recorded = { kind: AuditKind; text: string; at: number | undefined };

function setup(options: Partial<Parameters<typeof createMutationAuditor>[0]> = {}) {
  vi.useFakeTimers();
  const records: Recorded[] = [];
  const auditor = createMutationAuditor({
    record: (kind, text, at) => records.push({ kind, text, at }),
    locale: ptBR,
    fieldLabels: { qty: "quantity" },
    derivedField: /^margin/,
    redactedScopes: new Set(["customer"]),
    ...options,
  });
  return { auditor, records };
}

const texts = (records: Recorded[]) => records.map((r) => r.text);

afterEach(() => {
  vi.useRealTimers();
});

describe("lineFields and deprecated removal modes", () => {
  it("names lines by the configured code field", () => {
    const { auditor, records } = setup({ lineFields: { code: "sku" } });
    auditor.itemUpdate({
      item: { id: "a", sku: "A-7", qty: 1 },
      index: 0,
      patch: { qty: 2 },
    });
    auditor.linesAppended([{ sku: "B-9" }], []);
    auditor.flushAll();
    expect(texts(records).join("|")).toContain("linha 1 (cód A-7)");
    expect(texts(records).join("|")).toContain("linha 1 (cód B-9)");
  });

  it("accepts the old Portuguese modes, normalized and warned once per value", () => {
    const { auditor, records } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const lines = [{ item: { code: "1" }, index: 0 }];
    auditor.linesRemoved(lines, "removida");
    auditor.linesRemoved(lines, "excluida");
    auditor.linesRemoved(lines, "excluida");
    expect(texts(records)).toEqual([
      "linha removida: linha 1 (cód 1)",
      "linha excluída: linha 1 (cód 1)",
      "linha excluída: linha 1 (cód 1)",
    ]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});

describe("edits by the user", () => {
  it("merges typing into one edit with the first before and last after", () => {
    const { auditor, records } = setup();
    const item = { id: "a", code: "10", qty: 1 };
    auditor.itemUpdate({ item, index: 0, patch: { qty: 10 } });
    vi.advanceTimersByTime(300);
    auditor.itemUpdate({ item, index: 0, patch: { qty: 105 } });
    expect(records).toEqual([]);
    vi.advanceTimersByTime(1_200);
    expect(texts(records)).toEqual(["linha 1 (cód 10) quantity 1 → 105"]);
    expect(records[0]!.kind).toBe("edit");
  });

  it("leaves out derived fields on item updates", () => {
    const { auditor, records } = setup();
    auditor.itemUpdate({
      item: { id: "a", qty: 1, marginPct: 1 },
      index: 1,
      patch: { qty: 2, marginPct: 9 },
    });
    auditor.flushAll();
    expect(texts(records)).toEqual(["linha 2 quantity 1 → 2"]);
  });

  it("never writes personal data of a redacted scope, but keeps the others", () => {
    const { auditor, records } = setup();
    auditor.fieldsUpdate("customer", { name: "" }, { name: "Jane Doe" });
    auditor.fieldsUpdate("header", { stage: "a" }, { stage: "b" });
    auditor.flushAll();
    expect(texts(records)).toEqual(["customer name vazio → preenchido", 'header stage "a" → "b"']);
  });

  it("turns a flood of edits into one bulk summary", () => {
    const { auditor, records } = setup();
    for (let index = 0; index < 60; index += 1) {
      auditor.itemUpdate({
        item: { id: `i${index}`, qty: 1 },
        index,
        patch: { qty: 2 },
      });
    }
    auditor.flushAll();
    const bulk = records.filter((r) => r.text.startsWith("atualização em lote"));
    expect(bulk).toHaveLength(1);
    expect(bulk[0]!.text).toMatch(/\(\+\d+ mudanças\)$/);
    expect(
      records.filter((r) => !r.text.startsWith("atualização") && r.text.includes("quantity")),
    ).toHaveLength(40);
  });
});

describe("changes from the server", () => {
  it("becomes one summary after quiet, listing the first details", () => {
    const { auditor, records } = setup();
    for (let index = 0; index < 4; index += 1) {
      auditor.itemUpdate({
        item: { id: `i${index}`, qty: 1 },
        index,
        patch: { qty: 2 },
        source: "remote",
      });
    }
    expect(records).toEqual([]);
    vi.advanceTimersByTime(800);
    expect(records).toHaveLength(1);
    expect(records[0]!.kind).toBe("remote");
    expect(records[0]!.text).toMatch(/^retorno do servidor mudou 4 linhas ou campos: /);
  });

  it("closes early when the streak lasts too long", () => {
    const { auditor, records } = setup();
    const push = (id: string, index: number) =>
      auditor.itemUpdate({
        item: { id, qty: 1 },
        index,
        patch: { qty: 2 },
        source: "remote",
      });
    for (let index = 0; index < 8; index += 1) {
      push(`row${index}`, index);
      if (index < 6) expect(records).toHaveLength(0);
      vi.advanceTimersByTime(790);
    }
    push("last", 8);
    // The streak passed 5s: it closed instead of growing.
    expect(records).toHaveLength(1);
    expect(records[0]!.text).toContain("mudou 8 linhas ou campos");
  });
});

describe("lines", () => {
  const rows = [
    { id: "a", code: "1" },
    { id: "b", code: "2" },
  ];

  it("describes appended, inserted and removed lines", () => {
    const { auditor, records } = setup();
    auditor.linesAppended([{ code: "9" }], rows);
    auditor.lineInsertedAfter("a", { code: "5" }, rows);
    auditor.lineInsertedAfter("zzz", { code: "6" }, rows);
    auditor.linesInsertedBefore("b", [{ code: "7" }, { code: "8" }], rows);
    auditor.linesInsertedBefore("zzz", [{ code: "4" }], rows);
    auditor.lineRemoved("a", rows);
    auditor.lineRemoved("zzz", rows);
    expect(texts(records)).toEqual([
      "linha adicionada: linha 3 (cód 9)",
      "linha adicionada depois da linha 1: linha 2 (cód 5)",
      "linha adicionada: linha 3 (cód 6)",
      "2 linhas adicionadas antes da linha 2: linha 2 (cód 7), linha 3 (cód 8)",
      "linha adicionada: linha 3 (cód 4)",
      "linha removida: linha 1 (cód 1)",
    ]);
  });

  it("lists at most four lines and counts the rest, with the reason", () => {
    const { auditor, records } = setup();
    const lines = Array.from({ length: 6 }, (_, index) => ({
      item: { code: String(index) },
      index,
    }));
    auditor.linesRemoved(lines, "deleted", "local", "wrong customer");
    auditor.linesRemoved([], "deleted");
    expect(records).toHaveLength(1);
    expect(records[0]!.text).toBe(
      "linhas excluídas: linha 1 (cód 0), linha 2 (cód 1), linha 3 (cód 2), linha 4 (cód 3) (+2) · motivo wrong customer",
    );
  });

  it("marks server-side line changes as remote", () => {
    const { auditor, records } = setup();
    auditor.linesAppended([{ code: "1" }], [], "remote");
    auditor.documentReplaced(1, "remote");
    auditor.documentReplaced(3);
    expect(records.map((r) => r.kind)).toEqual(["remote", "remote", "edit"]);
    expect(texts(records).slice(1)).toEqual([
      "documento carregado com 1 linha",
      "documento carregado com 3 linhas",
    ]);
  });
});

describe("untrack and installation", () => {
  it("runs every state read through the injected untrack", () => {
    const untrack = vi.fn((read: () => unknown) => read()) as unknown as <T>(read: () => T) => T;
    const { auditor } = setup({ untrack });
    auditor.itemUpdate({
      item: { id: "a", qty: 1 },
      index: 0,
      patch: { qty: 2 },
    });
    auditor.fieldsUpdate("h", {}, {});
    auditor.linesAppended([], []);
    auditor.lineInsertedAfter("a", {}, []);
    auditor.linesInsertedBefore("a", [], []);
    auditor.lineRemoved("a", []);
    auditor.linesRemoved([], "removed");
    expect(untrack).toHaveBeenCalledTimes(7);
  });

  it("installs one auditor and a late uninstall of an old one does not remove the new", () => {
    const first = setup().auditor;
    const second = setup().auditor;
    const removeFirst = installMutationAuditor(first);
    expect(activeMutationAuditor()).toBe(first);
    const removeSecond = installMutationAuditor(second);
    removeFirst();
    expect(activeMutationAuditor()).toBe(second);
    removeSecond();
    expect(activeMutationAuditor()).toBeNull();
  });
});

describe("personal data by field key", () => {
  it("redacts the fields listed in redactedFields on an item update", () => {
    const { auditor, records } = setup({ redactedFields: ["phone"] });
    const item = { id: "a", code: "10", phone: "", qty: 1 };
    auditor.itemUpdate({ item, index: 0, patch: { phone: "11 4002-8922" } });
    auditor.flushAll();
    expect(texts(records).join(" ")).toContain("vazio → preenchido");
    expect(texts(records).join(" ")).not.toContain("4002");
  });

  it("redacts the fields named in the call itself", () => {
    const { auditor, records } = setup();
    const item = { id: "a", code: "10", secret: "", qty: 1 };
    auditor.itemUpdate({
      item,
      index: 0,
      patch: { secret: "new", qty: 2 },
      redactFields: ["secret"],
    });
    auditor.flushAll();
    const all = texts(records).join(" ");
    expect(all).toContain("secret vazio → preenchido");
    expect(all).not.toContain('"new"');
    expect(all).toContain("quantity 1 → 2");
  });
});
