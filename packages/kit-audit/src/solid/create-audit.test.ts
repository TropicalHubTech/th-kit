import "../test-kit/solid-client.ts";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import type { AuditBatch, AuditTransport } from "../core/index.ts";
import type { CreateAuditOptions } from "./create-audit.ts";

// Imported after the client build is in place.
const { createRoot, createSignal } = await import("solid-js");
const { activeMutationAuditor } = await import("../core/index.ts");
const { createAudit } = await import("./create-audit.ts");

let sent: Array<{ objectId: string; batch: AuditBatch }>;

function transportFor(objectId: string): AuditTransport {
  return {
    send: async (batch) => {
      sent.push({ objectId, batch: structuredClone(batch) });
      return { ok: true };
    },
  };
}

function mount(options: Partial<CreateAuditOptions> & { id: string }) {
  const [objectId, setObjectId] = createSignal(options.id);
  const [summary, setSummary] = createSignal("");
  const dispose = createRoot((disposeRoot) => {
    createAudit({
      objectId,
      userId: () => "u1",
      version: "1.0.0",
      transport: transportFor,
      documentSummary: summary,
      captures: { fetch: false, xhr: false, navigation: false },
      ...options,
    });
    return disposeRoot;
  });
  return { setObjectId, setSummary, dispose };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", {});
  vi.stubGlobal("innerWidth", 100);
  vi.stubGlobal("innerHeight", 50);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  sent = [];
});

sent = [];

describe("createAudit", () => {
  it("opens a session for the object, with the subject and the declared user", async () => {
    const t = mount({
      id: "42",
      userName: () => "Dev",
      subject: (id) => `object ${id}`,
    });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.objectId).toBe("42");
    expect(sent[0]!.batch).toMatchObject({
      userId: "u1",
      userName: "Dev",
      source: "browser",
    });
    expect(sent[0]!.batch.events[0]!.text).toContain("abriu a tela · object 42");
    t.dispose();
  });

  it("hands the `device` option to the browser audit, and stops the collection with the session", async () => {
    const t = mount({
      id: "9",
      device: { groups: { health: true, errors: true } },
    });
    await vi.dynamicImportSettled(); // the collector loads on demand
    await vi.advanceTimersByTimeAsync(12_000);
    const kinds = sent.flatMap((entry) => entry.batch.events.map((event) => event.kind));
    expect(kinds).toContain("device");
    t.dispose();
    sent = [];
    await vi.advanceTimersByTimeAsync(300_000);
    expect(sent).toEqual([]);
  });

  it("records nothing while there is no object, and starts when it appears", async () => {
    const t = mount({ id: "" });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent).toEqual([]);
    t.setObjectId("7");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent[0]!.objectId).toBe("7");
    t.dispose();
  });

  it("does nothing on the server (no window)", async () => {
    vi.unstubAllGlobals();
    const t = mount({ id: "1" });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent).toEqual([]);
    t.dispose();
  });

  it("switching object finalizes the old session and opens a new one", async () => {
    const t = mount({ id: "1" });
    await vi.advanceTimersByTimeAsync(0);
    t.setObjectId("2");
    await vi.advanceTimersByTimeAsync(12_000);
    expect(sent.map((entry) => entry.objectId)).toEqual(["1", "2"]);
    expect(sent[0]!.batch.sessionId).not.toBe(sent[1]!.batch.sessionId);
    t.dispose();
  });

  it("writes a line for each document that arrives", async () => {
    const t = mount({ id: "1" });
    await vi.advanceTimersByTimeAsync(0);
    t.setSummary("document loaded: 3 lines");
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((entry) => entry.batch.events.map((event) => event.text));
    expect(texts).toContain("document loaded: 3 lines");
    t.dispose();
  });

  it("installs the mutation auditor while open and removes it on dispose", async () => {
    const t = mount({
      id: "1",
      mutations: { redactedScopes: new Set(["customer"]) },
    });
    await vi.advanceTimersByTimeAsync(0);
    const auditor = activeMutationAuditor();
    expect(auditor).not.toBeNull();
    auditor!.fieldsUpdate("customer", { name: "" }, { name: "Jane" });
    await vi.advanceTimersByTimeAsync(12_000);
    const texts = sent.flatMap((entry) => entry.batch.events.map((event) => event.text));
    expect(texts).toContain("customer name vazio → preenchido");
    t.dispose();
    expect(activeMutationAuditor()).toBeNull();
  });

  it("delivers what is left when the screen is left", async () => {
    const t = mount({ id: "1" });
    await vi.advanceTimersByTimeAsync(0);
    t.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.length).toBe(1);
    expect(sent[0]!.batch.events[0]!.kind).toBe("open");
  });
});
