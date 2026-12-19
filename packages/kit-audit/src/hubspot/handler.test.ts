import { describe, expect, it } from "bun:test";
import { vi } from "../test-kit/vi.ts";
import { createAuditError, createAuditHandler } from "./index.ts";

const T0 = Date.UTC(2026, 9, 16, 17, 2, 31);

function body() {
  return {
    sessionId: "sess-aaaa1111",
    sentAt: T0,
    openedAt: T0,
    userId: "51960450",
    version: "1.19.0",
    screen: "1366x650",
    events: [{ n: 1, at: T0, kind: "open", text: "opened the screen" }],
  };
}

describe("createAuditHandler", () => {
  it("accepts an object and hands the id and the body to the appender", async () => {
    const append = vi.fn(async () => ({ stored: 1, duplicate: false }));
    const out = await createAuditHandler({ append })("777", body());
    expect(out).toEqual({
      status: 200,
      json: { ok: true, stored: 1, duplicate: false },
    });
    expect(append).toHaveBeenCalledWith(
      "777",
      expect.objectContaining({ sessionId: "sess-aaaa1111" }),
    );
  });

  it("accepts a JSON string, which is what sendBeacon sends as text/plain", async () => {
    const append = vi.fn(async () => ({ stored: 1, duplicate: false }));
    const out = await createAuditHandler({ append })("777", JSON.stringify(body()));
    expect(out.status).toBe(200);
    expect(append).toHaveBeenCalledWith(
      "777",
      expect.objectContaining({ sessionId: "sess-aaaa1111" }),
    );
  });

  it("text that is not JSON becomes an empty body: 400, not 500", async () => {
    const append = vi.fn(async (_id: unknown, parsed: unknown) => {
      if (parsed === null) throw createAuditError("AUDIT_INVALID_REQUEST", 400);
      return { stored: 0, duplicate: false };
    });
    const out = await createAuditHandler({ append })("777", "not json");
    expect(append).toHaveBeenCalledWith("777", null);
    expect(out).toEqual({
      status: 400,
      json: {
        error: "AUDIT_INVALID_REQUEST",
        message: "dealId numérico, sessionId e events com n são obrigatórios",
      },
    });
  });

  it("a HubSpot failure becomes an error with upstreamStatus so the screen keeps the batch", async () => {
    const append = vi.fn(async () => {
      throw createAuditError("AUDIT_NOT_SAVED", 429, "HubSpot says: secret detail", {
        upstreamStatus: 429,
      });
    });
    const out = await createAuditHandler({ append })("777", body());
    expect(out).toEqual({
      status: 429,
      json: {
        error: "AUDIT_NOT_SAVED",
        upstreamStatus: 429,
      },
    });
  });

  it("leaves upstreamStatus out when there is none", async () => {
    const append = vi.fn(async () => {
      throw createAuditError("AUDIT_BUSY", 429, "too many pending audit batches");
    });
    const out = await createAuditHandler({ append })("777", body());
    expect(out.json).toEqual({
      error: "AUDIT_BUSY",
      message: "too many pending audit batches",
    });
  });

  it("maps each kind of failure to its status", async () => {
    const cases: Array<[string, number, number]> = [
      ["AUDIT_DEAL_NOT_FOUND", 404, 404],
      ["AUDIT_NOT_SAVED", 503, 503],
      ["AUDIT_NOT_SAVED", 502, 502],
      ["AUDIT_NOT_CONFIGURED", 500, 500],
      ["AUDIT_INTERNAL", 500, 500],
    ];
    for (const [code, status, expected] of cases) {
      const append = vi.fn(async () => {
        throw createAuditError(code, status, "x");
      });
      const out = await createAuditHandler({ append })("777", body());
      expect(out.status).toBe(expected);
      expect(out.json).toMatchObject({ error: code });
    }
  });

  it("an unexpected error is a 500 AUDIT_NOT_SAVED without leaking its message", async () => {
    const append = vi.fn(async () => {
      throw new Error("surprise");
    });
    const out = await createAuditHandler({ append })("777", body());
    expect(out).toEqual({
      status: 500,
      json: { error: "AUDIT_NOT_SAVED" },
    });
  });

  it("survives a non-error rejection", async () => {
    const append = vi.fn(async () => {
      throw undefined;
    });
    const out = await createAuditHandler({ append })("777", body());
    expect(out.status).toBe(500);
    expect(out.json).toMatchObject({ error: "AUDIT_NOT_SAVED" });
  });
});
