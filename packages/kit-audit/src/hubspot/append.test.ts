import { describe, expect, it } from "bun:test";
import { appendAuditBatch } from "./append.ts";
import type { NormalizedAuditBatch } from "./batch.ts";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { decodeAuditValue } from "./codec.ts";
import { parseAuditLog, sessionsOf } from "./model.ts";

// 16/10/2026 23:59:00 in America/Sao_Paulo.
const BEFORE_MIDNIGHT = Date.UTC(2026, 9, 17, 2, 59, 0);
const MINUTE = 60_000;

function batch(
  events: Array<{ n: number; at: number; text?: string; kind?: string }>,
): NormalizedAuditBatch {
  return {
    sessionId: "sess-aaaa1111",
    openedAt: BEFORE_MIDNIGHT,
    userId: "1",
    userName: "",
    version: "1",
    screen: "",
    events: events.map((event) => ({
      n: event.n,
      at: event.at,
      kind: (event.kind ?? "click") as "click",
      text: event.text ?? `event ${event.n}`,
    })),
  };
}

function linesOf(value: string): string[] {
  const log = parseAuditLog(decodeAuditValue(value, profile), profile);
  return sessionsOf(log)[0]!.lines;
}

const options = { now: BEFORE_MIDNIGHT, env: "test" };

describe("appendAuditBatch", () => {
  it("prints events in time order, and by number when the time is the same", () => {
    const { value } = appendAuditBatch(
      "",
      batch([
        { n: 1, at: BEFORE_MIDNIGHT + 5000, text: "late" },
        { n: 2, at: BEFORE_MIDNIGHT, text: "early" },
        { n: 4, at: BEFORE_MIDNIGHT + 1000, text: "sameb" },
        { n: 3, at: BEFORE_MIDNIGHT + 1000, text: "samea" },
      ]),
      options,
      profile,
    );
    expect(linesOf(value).map((line) => line.split(" ").at(-1))).toEqual([
      "early",
      "samea",
      "sameb",
      "late",
    ]);
  });

  it("tells how many events did not arrive, at the time of the first one that did", () => {
    const { value } = appendAuditBatch(
      "",
      batch([
        { n: 4, at: BEFORE_MIDNIGHT + 9000 },
        { n: 5, at: BEFORE_MIDNIGHT + 3000 },
      ]),
      options,
      profile,
    );
    const lines = linesOf(value);
    expect(lines[0]).toBe(
      "23:59:03 aviso  3 eventos não chegaram (limite da tela, falha de envio ou omitidos por tamanho)",
    );
    const single = appendAuditBatch("", batch([{ n: 2, at: BEFORE_MIDNIGHT }]), options, profile);
    expect(linesOf(single.value)[0]).toContain("1 evento não chegou");
  });

  it("writes the date mark once when the day changes, and keeps it across batches", () => {
    const first = appendAuditBatch(
      "",
      batch([
        { n: 1, at: BEFORE_MIDNIGHT },
        { n: 2, at: BEFORE_MIDNIGHT + 2 * MINUTE },
      ]),
      options,
      profile,
    );
    expect(linesOf(first.value).filter((line) => line.startsWith("---"))).toEqual([
      "--- 17/10/2026",
    ]);
    const second = appendAuditBatch(
      first.value,
      batch([{ n: 3, at: BEFORE_MIDNIGHT + 3 * MINUTE }]),
      options,
      profile,
    );
    expect(linesOf(second.value).filter((line) => line.startsWith("---"))).toEqual([
      "--- 17/10/2026",
    ]);
  });

  it("finds the date mark even when it is the first line of the session", () => {
    // The session starts on the 16th, but its first event is already on the 17th.
    const first = appendAuditBatch(
      "",
      { ...batch([{ n: 1, at: BEFORE_MIDNIGHT + 2 * MINUTE }]) },
      options,
      profile,
    );
    expect(linesOf(first.value)[0]).toBe("--- 17/10/2026");
    const second = appendAuditBatch(
      first.value,
      batch([{ n: 2, at: BEFORE_MIDNIGHT + 3 * MINUTE }]),
      options,
      profile,
    );
    expect(linesOf(second.value).filter((line) => line.startsWith("---"))).toHaveLength(1);
  });

  it("counts errors in the header and leaves a plain resend untouched", () => {
    const first = appendAuditBatch(
      "",
      batch([{ n: 1, at: BEFORE_MIDNIGHT, kind: "error", text: "boom" }]),
      options,
      profile,
    );
    const log = parseAuditLog(decodeAuditValue(first.value, profile), profile);
    expect(sessionsOf(log)[0]).toMatchObject({ errors: 1, seq: 1 });
    const again = appendAuditBatch(
      first.value,
      batch([{ n: 1, at: BEFORE_MIDNIGHT, kind: "error", text: "boom" }]),
      options,
      profile,
    );
    expect(again).toMatchObject({
      duplicate: true,
      appended: 0,
      value: first.value,
    });
  });

  it("starts over, with a note, when the stored compressed value is unreadable", () => {
    const { value } = appendAuditBatch(
      `${profile.compressedPrefix}not-gzip`,
      batch([{ n: 1, at: BEFORE_MIDNIGHT }]),
      options,
      profile,
    );
    const log = parseAuditLog(decodeAuditValue(value, profile), profile);
    expect(log.preamble[0]).toContain("ilegível");
    expect(sessionsOf(log)).toHaveLength(1);
  });

  it("keeps a duplicate resend byte for byte, compressed value included", () => {
    const big = batch(
      Array.from({ length: 200 }, (_, index) => ({
        n: index + 1,
        at: BEFORE_MIDNIGHT + index,
        text: `event ${index} ${"abc".repeat(80)}`,
      })),
    );
    const first = appendAuditBatch("", big, { ...options, budget: 3000 }, profile);
    expect(first.compressed).toBe(true);
    const again = appendAuditBatch(first.value, big, options, profile);
    expect(again).toMatchObject({ duplicate: true, compressed: true });
    expect(again.value).toBe(first.value);
  });

  it("fires onNearLimit only above 80% of the budget", () => {
    const calls: number[] = [];
    const probe = appendAuditBatch("", batch([{ n: 1, at: BEFORE_MIDNIGHT }]), options, profile);
    const size = probe.value.length;
    const run = (budget: number) =>
      appendAuditBatch(
        "",
        batch([{ n: 1, at: BEFORE_MIDNIGHT }]),
        { ...options, budget, onNearLimit: (info) => calls.push(info.ratio) },
        profile,
      );
    run(Math.ceil(size / 0.8) + 1);
    expect(calls).toEqual([]);
    run(Math.ceil(size / 0.8) - 2);
    expect(calls).toHaveLength(1);
  });
});
