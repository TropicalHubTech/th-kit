import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { AUDIT_SCHEMA_VERSION } from "./event.ts";
import type { AuditLocale } from "./locale.ts";
import { ptBR } from "./locale/pt-br.ts";
import { setup } from "./test-kit.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

// The next file runs in the same process, and needs a clock that moves.
afterEach(() => {
  vi.useRealTimers();
});

describe("batch contract", () => {
  it("carries the schema version and omits source when not given", async () => {
    const t = setup();
    t.recorder.record("info", "a");
    await t.recorder.flush();
    expect(t.sent[0]).toMatchObject({
      schemaVersion: AUDIT_SCHEMA_VERSION,
      sessionId: "s1",
      userId: "u1",
      screen: "100x100",
    });
    expect(t.sent[0]).not.toHaveProperty("source");
  });

  it("declares the source and defaults an absent screen to empty", async () => {
    const t = setup({ source: "node" });
    t.recorder.record("info", "a");
    await t.recorder.flush();
    expect(t.sent[0]).toMatchObject({ source: "node" });

    const noScreen = setup({ screen: undefined });
    noScreen.recorder.record("info", "a");
    await noScreen.recorder.flush();
    expect(noScreen.sent[0]!.screen).toBe("");
  });
});

describe("privacy hook", () => {
  it("rewrites the text before it enters the buffer", async () => {
    const t = setup({ sanitizeText: (text) => text.replace(/\d{3}/g, "###") });
    t.recorder.record("info", "phone 555 done");
    await t.recorder.flush();
    expect(t.sent[0]!.events[0]!.text).toBe("phone ### done");
  });

  it("drops the event, and says so, when the hook throws (never leaks)", async () => {
    let first = true;
    const t = setup({
      sanitizeText: (text) => {
        if (first) {
          first = false;
          throw new Error("boom");
        }
        return text;
      },
    });
    t.recorder.record("info", "secret");
    t.recorder.record("info", "kept");
    await t.recorder.flush();
    const texts = t.sent[0]!.events.map((event) => event.text);
    expect(texts).toEqual(["a tela descartou 1 evento por excesso de atividade", "kept"]);
  });

  it("ignores an event the hook empties", async () => {
    const t = setup({ sanitizeText: () => "   " });
    t.recorder.record("info", "x");
    expect(t.recorder.buffered).toBe(0);
  });
});

describe("locale", () => {
  it("writes every core sentence through the given locale", async () => {
    const english: AuditLocale = {
      ...ptBR,
      repeated: (base, count) => `${base} (x${count})`,
      droppedEvents: (count) => `dropped ${count}`,
    };
    const t = setup({ locale: english });
    t.recorder.record("click", "clicked");
    t.recorder.record("click", "clicked");
    await t.recorder.flush();
    expect(t.sent[0]!.events[0]!.text).toBe("clicked (x2)");
  });
});
