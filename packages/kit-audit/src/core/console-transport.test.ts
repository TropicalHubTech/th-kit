import { describe, expect, it } from "bun:test";
import { createConsoleTransport } from "./console-transport.ts";
import type { AuditBatch } from "./event.ts";

const batch = (events: AuditBatch["events"]): AuditBatch => ({
  sessionId: "s1",
  sentAt: 0,
  openedAt: 0,
  userId: "u",
  version: "1",
  screen: "",
  events,
});

describe("createConsoleTransport", () => {
  it("prints one line per event and reports success without sending anywhere", async () => {
    const lines: string[] = [];
    const transport = createConsoleTransport({
      log: (line) => lines.push(line),
    });
    const result = await transport.send(
      batch([
        {
          n: 1,
          at: Date.UTC(2026, 10, 3, 14, 2, 11),
          kind: "click",
          text: "clicou",
        },
        {
          n: 2,
          at: Date.UTC(2026, 10, 3, 14, 2, 12),
          kind: "error",
          text: "falhou",
        },
      ]),
    );
    expect(result).toEqual({ ok: true });
    expect(lines).toEqual([
      "[audit s1 #1 14:02:11 click] clicou",
      "[audit s1 #2 14:02:12 error] falhou",
    ]);
  });

  it("does not print a resent event twice", async () => {
    const lines: string[] = [];
    const transport = createConsoleTransport({
      log: (line) => lines.push(line),
    });
    const first = batch([{ n: 1, at: 0, kind: "info", text: "a" }]);
    await transport.send(first);
    await transport.send(batch([...first.events, { n: 2, at: 0, kind: "info", text: "b" }]));
    expect(lines).toHaveLength(2);
  });

  it("never fails when the log function throws", async () => {
    const transport = createConsoleTransport({
      log: () => {
        throw new Error("closed");
      },
    });
    await expect(
      transport.send(batch([{ n: 1, at: 0, kind: "info", text: "a" }])),
    ).resolves.toEqual({ ok: true });
  });
});
