import { describe, expect, it } from "bun:test";
import type { LogRecord } from "@opentelemetry/api-logs";
import type { AuditBatch } from "../core/index.ts";
import { createOtelAuditTransport } from "./index.ts";

const batch: AuditBatch = {
  sessionId: "sess-abc123",
  sentAt: 10,
  openedAt: 1,
  userId: "7",
  version: "2",
  screen: "",
  source: "node",
  events: [
    { n: 4, at: 100, kind: "api", text: "POST /a · req ab12cd" },
    { n: 5, at: 200, kind: "error", text: "falhou" },
    { n: 6, at: 300, kind: "warn", text: "devagar" },
  ],
};

describe("createOtelAuditTransport", () => {
  it("emits one record per event with session, n and request id", async () => {
    const records: LogRecord[] = [];
    const transport = createOtelAuditTransport({
      logger: { emit: (record) => void records.push(record) },
    });
    expect(await transport.send(batch)).toEqual({ ok: true });
    expect(records).toHaveLength(3);
    expect(records[0]).toMatchObject({
      timestamp: 100,
      severityText: "INFO",
      body: "POST /a · req ab12cd",
      attributes: {
        "session.id": "sess-abc123",
        "audit.n": 4,
        "audit.kind": "api",
        "audit.request_id": "ab12cd",
        "audit.source": "node",
      },
    });
    expect(records[1]?.severityText).toBe("ERROR");
    expect(records[2]?.severityText).toBe("WARN");
    expect(records[1]?.attributes).not.toHaveProperty("audit.request_id");
  });

  it("does not throw nor retry when the logger fails", async () => {
    const transport = createOtelAuditTransport({
      logger: {
        emit: () => {
          throw new Error("collector down");
        },
      },
    });
    expect(await transport.send(batch)).toEqual({ ok: false, retry: false });
  });
});
