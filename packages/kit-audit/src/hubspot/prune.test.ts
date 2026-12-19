import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";
import { encodeAuditValue } from "./codec.ts";
import {
  eventCount,
  renderAuditLog,
  sessionsOf,
  type AuditLog,
  type AuditOmitted,
  type AuditSession,
} from "./model.ts";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { pruneAuditLog, shrinkAuditLines } from "./prune.ts";

/** Deterministic text that gzip cannot shrink much. */
function noise(seed: number | string, length: number): string {
  let out = "";
  for (let block = 0; out.length < length; block += 1) {
    out += createHash("sha256").update(`${seed}-${block}`).digest("base64");
  }
  return out.slice(0, length).replace(/[^A-Za-z0-9]/g, "q");
}

function session(
  id: string,
  startedLabel: string,
  options: { lines?: number; errors?: number } = {},
): AuditSession {
  const count = options.lines ?? 30;
  const errors = options.errors ?? 0;
  return {
    type: "session",
    id,
    startedLabel,
    userId: "1",
    userName: "",
    env: "test",
    version: "1",
    screen: "",
    seq: count,
    errors,
    lines: Array.from({ length: count }, (_, index) => {
      const label = index < errors ? "ERRO   " : "clique ";
      return `10:00:${String(index % 60).padStart(2, "0")} ${label}${noise(`${id}-${index}`, 60)}`;
    }),
  };
}

function sizeOf(log: AuditLog): number {
  return encodeAuditValue(renderAuditLog(log, profile), profile, 0).value.length;
}

const LABELS = [
  "10/03/2026 10:00:00",
  "05/03/2026 11:00:00",
  "28/02/2026 23:00:00",
  "01/12/2025 09:00:00",
  "20/03/2026 10:00:00",
  "21/03/2026 10:00:00",
];

function sixSessions(): AuditLog {
  return {
    preamble: [],
    items: LABELS.map((label, index) => session(`sess-${index}`, label)),
  };
}

function omittedOf(log: AuditLog): AuditOmitted[] {
  return log.items.filter((item): item is AuditOmitted => item.type === "omitted");
}

describe("pruneAuditLog: the omitted block", () => {
  it("drops the oldest clean middle sessions and says which period went", () => {
    const log = sixSessions();
    // Budget: what the record weighs without sessions 1 and 2.
    const expected: AuditLog = {
      preamble: [],
      items: [
        log.items[0]!,
        {
          type: "omitted",
          count: 2,
          fromLabel: LABELS[2]!,
          toLabel: LABELS[1]!,
        },
        log.items[3]!,
        log.items[4]!,
        log.items[5]!,
      ],
    };
    const budget = sizeOf(expected);
    const { log: pruned, pruned: didPrune } = pruneAuditLog(log, profile, budget);
    expect(didPrune).toBe(true);
    expect(sessionsOf(pruned).map((s) => s.id)).toEqual(["sess-0", "sess-3", "sess-4", "sess-5"]);
    const [marker] = omittedOf(pruned);
    expect(marker).toEqual({
      type: "omitted",
      count: 2,
      // Earliest and latest by date, not by text order or log order.
      fromLabel: "28/02/2026 23:00:00",
      toLabel: "05/03/2026 11:00:00",
    });
    // The block sits right after the first session.
    expect(pruned.items[1]?.type).toBe("omitted");
    expect(pruned.items[0]).toMatchObject({ id: "sess-0" });
  });

  it("puts the block first when the first session also goes, and merges the periods", () => {
    const log = sixSessions();
    const { log: pruned } = pruneAuditLog(log, profile, 330, {
      protectedSessionId: "sess-5",
    });
    expect(sessionsOf(pruned).map((s) => s.id)).toEqual(["sess-5"]);
    expect(pruned.items[0]).toEqual({
      type: "omitted",
      count: 5,
      fromLabel: "01/12/2025 09:00:00",
      toLabel: "20/03/2026 10:00:00",
    });
    expect(omittedOf(pruned)).toHaveLength(1);
  });

  it("keeps the last session when nothing says which one is current", () => {
    const { log: pruned } = pruneAuditLog(sixSessions(), profile, 330);
    expect(sessionsOf(pruned).map((s) => s.id)).toEqual(["sess-5"]);
  });

  it("keeps at most three preamble lines when it has to cut to the bone", () => {
    const log = sixSessions();
    log.preamble = Array.from({ length: 5 }, (_, i) => noise(i + 90, 300));
    const withThree: AuditLog = {
      preamble: log.preamble.slice(0, 3),
      items: [
        {
          type: "omitted",
          count: 5,
          fromLabel: LABELS[3]!,
          toLabel: LABELS[4]!,
        },
        { ...log.items[5]!, lines: [] } as AuditSession,
      ],
    };
    const { log: pruned } = pruneAuditLog(log, profile, sizeOf(withThree), {
      protectedSessionId: "sess-5",
    });
    expect(pruned.preamble.length).toBeLessThanOrEqual(3);
  });

  it("never returns more than the budget", () => {
    for (const budget of [200, 700, 1500, 3000]) {
      const { log: pruned } = pruneAuditLog(sixSessions(), profile, budget);
      expect(sizeOf(pruned)).toBeLessThanOrEqual(budget);
    }
  });
});

describe("pruneAuditLog: sessions with errors outlive the clean ones", () => {
  it("drops clean middle sessions before the ones with errors", () => {
    const log: AuditLog = {
      preamble: [],
      items: [
        session("sess-0", LABELS[0]!),
        session("sess-1", LABELS[1]!, { errors: 2 }),
        session("sess-2", LABELS[2]!),
        session("sess-3", LABELS[3]!),
        session("sess-4", LABELS[4]!),
      ],
    };
    const expected: AuditLog = {
      preamble: [],
      items: [
        log.items[0]!,
        {
          type: "omitted",
          count: 1,
          fromLabel: LABELS[2]!,
          toLabel: LABELS[2]!,
        },
        log.items[1]!,
        log.items[3]!,
        log.items[4]!,
      ],
    };
    const { log: pruned } = pruneAuditLog(log, profile, sizeOf(expected));
    expect(sessionsOf(pruned).map((s) => s.id)).toEqual(["sess-0", "sess-1", "sess-3", "sess-4"]);
  });

  it("shrinks the events of a middle session with errors before dropping it", () => {
    const big = session("sess-1", LABELS[1]!, { errors: 3, lines: 400 });
    const log: AuditLog = {
      preamble: [],
      items: [
        session("sess-0", LABELS[0]!, { lines: 5 }),
        big,
        session("sess-2", LABELS[2]!, { lines: 5 }),
        session("sess-3", LABELS[3]!, { lines: 5 }),
      ],
    };
    const budget = Math.floor(sizeOf(log) / 2);
    const { log: pruned } = pruneAuditLog(log, profile, budget);
    const kept = sessionsOf(pruned).find((s) => s.id === "sess-1");
    expect(kept).toBeDefined();
    expect(kept!.lines.length).toBeLessThan(400);
    expect(kept!.lines.some((line) => line.includes("ERRO"))).toBe(true);
    expect(kept!.lines.some((line) => line.startsWith("⋯"))).toBe(true);
  });

  it("does not touch a record that already fits", () => {
    const log = sixSessions();
    const result = pruneAuditLog(log, profile, sizeOf(log));
    expect(result.pruned).toBe(false);
    expect(result.log).toBe(log);
  });
});

describe("shrinkAuditLines", () => {
  const lines = (count: number) =>
    Array.from({ length: count }, (_, i) => `10:00:00 clique line ${i}`);
  const shape = { head: 2, tail: 2, context: 0 };

  it("leaves alone what is at most head + tail + 1 lines", () => {
    expect(shrinkAuditLines(lines(5), shape, profile)).toEqual(lines(5));
  });

  it("cuts the middle once there is more than that", () => {
    expect(shrinkAuditLines(lines(6), shape, profile)).toEqual([
      ...lines(6).slice(0, 2),
      "⋯ 2 eventos omitidos",
      ...lines(6).slice(4),
    ]);
    expect(shrinkAuditLines(lines(5 + 1), shape, profile)).toHaveLength(5);
  });

  it("keeps the date marks, which a line after midnight needs", () => {
    const input = [...lines(4), "--- 17/10/2026", ...lines(10)];
    const out = shrinkAuditLines(input, shape, profile);
    expect(out).toContain("--- 17/10/2026");
    expect(eventCount(out)).toBe(eventCount(input));
  });

  it("keeps context around errors and only the first and last errors of a flood", () => {
    const input = lines(60);
    const errorAt = [10, 20, 30, 40, 50, 55];
    for (const index of errorAt) input[index] = `10:00:00 ERRO   boom ${index}`;
    const out = shrinkAuditLines(input, { head: 1, tail: 1, context: 1, maxErrors: 4 }, profile);
    const keptErrors = out.filter((line) => line.includes("ERRO"));
    expect(keptErrors.map((line) => line.trim().split(" ").at(-1))).toEqual([
      "10",
      "20",
      "50",
      "55",
    ]);
    // One line of context around each kept error.
    expect(out).toContain(input[9]!);
    expect(out).toContain(input[21]!);
    expect(out).not.toContain(input[30]!);
    expect(out).not.toContain(input[31]!);
  });

  it("merges neighbouring omission counters", () => {
    const input = ["10:00:00 clique a", "⋯ 3 eventos omitidos", ...lines(10)];
    const out = shrinkAuditLines(input, { head: 1, tail: 1, context: 0 }, profile);
    expect(out).toEqual([
      "10:00:00 clique a",
      `⋯ ${eventCount(input.slice(1, -1))} eventos omitidos`,
      input.at(-1)!,
    ]);
  });
});
