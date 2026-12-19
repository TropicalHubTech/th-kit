import "../test-kit/solid-client.ts";
import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { ptBR } from "../core/locale/pt-br.ts";

// Imported after the client build is in place.
const { createEffect, createRoot, createSignal, untrack } = await import("solid-js");
const { createMutationAuditor } = await import("../core/index.ts");

/** A line whose fields are signals: reading one inside an effect subscribes it. */
function reactiveLine() {
  const [code, setCode] = createSignal("100");
  const [qty, setQty] = createSignal(1);
  const [id] = createSignal("l1");
  return {
    line: {
      get id() {
        return id();
      },
      get code() {
        return code();
      },
      get qty() {
        return qty();
      },
    },
    setCode,
    setQty,
  };
}

function runInEffect(call: () => void) {
  const runs = { count: 0 };
  const dispose = createRoot((disposeRoot) => {
    createEffect(() => {
      runs.count += 1;
      call();
    });
    return disposeRoot;
  });
  return { runs, dispose };
}

describe("auditor methods inside a reactive scope", () => {
  it("does not subscribe the caller to the fields it reads (with Solid untrack)", async () => {
    const auditor = createMutationAuditor({
      record: vi.fn(),
      locale: ptBR,
      untrack,
    });
    const { line, setCode, setQty } = reactiveLine();
    const lines = [line];
    const { runs, dispose } = runInEffect(() => {
      auditor.itemUpdate({ item: line, index: 0, patch: { qty: 5 } });
      auditor.fieldsUpdate("document", line, { qty: 7 });
      auditor.linesAppended([line], lines);
      auditor.lineInsertedAfter("l1", line, lines);
      auditor.linesInsertedBefore("l1", [line], lines);
      auditor.lineRemoved("l1", lines);
      auditor.linesRemoved([{ item: line, index: 0 }], "deleted");
    });
    await Promise.resolve();
    expect(runs.count).toBe(1);
    setCode("200");
    setQty(9);
    await Promise.resolve();
    expect(runs.count).toBe(1);
    dispose();
  });

  it("control: without untrack the same reads do subscribe the effect", async () => {
    const auditor = createMutationAuditor({ record: vi.fn(), locale: ptBR });
    const { line, setQty } = reactiveLine();
    const { runs, dispose } = runInEffect(() =>
      auditor.itemUpdate({ item: line, index: 0, patch: { qty: 5 } }),
    );
    await Promise.resolve();
    setQty(9);
    await Promise.resolve();
    expect(runs.count).toBe(2);
    dispose();
  });
});
