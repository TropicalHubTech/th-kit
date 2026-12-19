import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";
import {
  formatBenchLine,
  formatDeviceLine,
  formatHealthLine,
  formatLoadLine,
  resolveTextSanitizer,
} from "../core/index.ts";
import { deviceHealthPtBR } from "../core/locale/pt-br.ts";
import { appendAuditBatch } from "./append.ts";
import { normalizeAuditBatch } from "./batch.ts";
import { encodeAuditValue } from "./codec.ts";
import {
  eventCount,
  renderAuditLog,
  sessionsOf,
  type AuditLog,
  type AuditSession,
} from "./model.ts";
import { DEFAULT_FORMAT_PROFILE as profile } from "./profile.ts";
import { pruneAuditLog, shrinkAuditLines } from "./prune.ts";
import { readSessionTelemetry } from "./telemetry.ts";
import { summarizeAuditLog } from "./summary.ts";

const noise = (seed: string, length: number): string =>
  createHash("sha256").update(seed).digest("hex").repeat(8).slice(0, length);

const deviceLine = `10:00:01 disp   ${formatDeviceLine({ cpu: 8, ram_gb: 4 }, deviceHealthPtBR)}`;
const benchLine = `10:00:02 bench  ${formatBenchLine({ idx: 61, runs_ms: [160, 164, 170] }, deviceHealthPtBR)}`;
const clock = (second: number): string =>
  [10 + Math.floor(second / 3600), Math.floor(second / 60) % 60, second % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");

const healthLine = (second: number): string =>
  `${clock(second)} saude  ${formatHealthLine(
    {
      t0: second,
      secs: 60,
      bn: "device",
      lt_ms: 9000 + ((second * 7919) % 3001),
      heapPk_mb: 800 + ((second * 104729) % 977),
      inp75_ms: 100 + ((second * 31337) % 811),
      ttfb_ms: 100 + ((second * 7727) % 613),
    },
    deviceHealthPtBR,
  )}`;

function session(id: string, started: string, lines: string[], errors = 0): AuditSession {
  return {
    type: "session",
    id,
    startedLabel: started,
    userId: "1",
    userName: "",
    env: "test",
    version: "2.0",
    screen: "",
    seq: lines.length,
    errors,
    lines,
  };
}

const filler = (id: string, count: number): string[] =>
  Array.from(
    { length: count },
    (_, index) =>
      `11:00:${String(index % 60).padStart(2, "0")} clique ${noise(`${id}${index}`, 70)}`,
  );

describe("the telemetry lines in the record", () => {
  it("survive the default text redactor and the event size limit untouched", () => {
    const redact = resolveTextSanitizer(undefined)!;
    for (const text of [
      formatDeviceLine(
        { cpu: 8, tz: "America/Sao_Paulo", quota: "100g", usage: "500m" },
        deviceHealthPtBR,
      ),
      formatBenchLine({ idx: 61, runs_ms: [160, 164, 170] }, deviceHealthPtBR),
      formatHealthLine(
        { t0: 3540, secs: 60, lt_ms: 11800, heapPk_mb: 1450, probe_ms: 95 },
        deviceHealthPtBR,
      ),
    ]) {
      expect(redact(text)).toBe(text);
      expect(text.length).toBeLessThanOrEqual(320);
    }
  });

  it("are read per session, parsed, ignoring sessions without any and lines that do not parse", () => {
    const log: AuditLog = {
      preamble: [],
      items: [
        session("quiet", "10/03/2026 09:00:00", ["09:00:00 abre   opened"]),
        session("with", "10/03/2026 10:00:00", [
          deviceLine,
          benchLine,
          healthLine(60),
          "10:02:00 saude  texto sem campos",
          healthLine(120),
          "10:03:00 clique ok",
        ]),
      ],
    };
    const read = readSessionTelemetry(renderAuditLog(log, profile));
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({
      sessionId: "with",
      version: "2.0",
      device: { cpu: 8, ram_gb: 4 },
      bench: { idx: 61, runs_ms: [160, 164, 170] },
    });
    expect(read[0]?.health.map((summary) => summary.t0)).toEqual([60, 120]);
    expect(read[0]?.benchRuns).toHaveLength(1);
  });

  it("carry the initial load apart from the minute windows, within the size limit", () => {
    const redact = resolveTextSanitizer(undefined)!;
    const text = formatLoadLine(
      {
        ttfb_ms: 210,
        load_ms: 1800,
        jsN: 24,
        jsMs: 4800,
        slowTop: [{ name: "/assets/app.js", ms: 1200 }],
      },
      "tempos da carga inicial",
    );
    expect(redact(text)).toBe(text);
    expect(text.length).toBeLessThanOrEqual(320);
    const log: AuditLog = {
      preamble: [],
      items: [
        session("s", "10/03/2026 10:00:00", [
          deviceLine,
          `10:00:03 saude  ${text}`,
          healthLine(60),
        ]),
      ],
    };
    const read = readSessionTelemetry(renderAuditLog(log, profile))[0];
    expect(read?.load).toMatchObject({ ttfb_ms: 210, jsN: 24 });
    expect(read?.health.map((summary) => summary.t0)).toEqual([60]);
  });

  it("are read from a compressed value and a corrupt one gives an empty list", () => {
    const log: AuditLog = {
      preamble: [],
      items: [session("s", "10/03/2026 10:00:00", [deviceLine, ...filler("s", 200)])],
    };
    const encoded = encodeAuditValue(renderAuditLog(log, profile), profile, 1000);
    expect(encoded.value.startsWith(profile.compressedPrefix)).toBe(true);
    expect(readSessionTelemetry(encoded.value)[0]?.device).toEqual({
      cpu: 8,
      ram_gb: 4,
    });
    expect(readSessionTelemetry(`${profile.compressedPrefix}@@@`)).toEqual([]);
  });

  it("do not count as events in the summary", () => {
    const log: AuditLog = {
      preamble: [],
      items: [
        session("s", "10/03/2026 10:00:00", [
          "10:00:00 abre   opened",
          deviceLine,
          healthLine(3000),
        ]),
      ],
    };
    const summary = summarizeAuditLog(log, profile);
    expect(summary.perSession[0]?.durationSeconds).toBe(0);
    expect(summary).toMatchObject({ warnings: 0, errors: 0, slowRequests: [] });
  });
});

describe("the telemetry kinds on the way in", () => {
  it("are written with their own labels and read back from the record", () => {
    const body = {
      sessionId: "sess-tele0001",
      sentAt: 0,
      openedAt: Date.UTC(2026, 9, 17, 12, 0, 0),
      userId: "1",
      version: "2.0",
      screen: "",
      events: [
        {
          n: 1,
          at: Date.UTC(2026, 9, 17, 12, 0, 1),
          kind: "device",
          text: "perfil do dispositivo cpu=4",
        },
        {
          n: 2,
          at: Date.UTC(2026, 9, 17, 12, 0, 2),
          kind: "bench",
          text: "teste idx=50",
        },
        {
          n: 3,
          at: Date.UTC(2026, 9, 17, 12, 1, 0),
          kind: "health",
          text: "saúde secs=60 lt_ms=10",
        },
      ],
    };
    const normalized = normalizeAuditBatch(body, Date.UTC(2026, 9, 17, 12, 2, 0), profile)!;
    expect(normalized.events.map((event) => event.kind)).toEqual(["device", "bench", "health"]);
    const { value } = appendAuditBatch(
      "",
      normalized,
      { now: Date.UTC(2026, 9, 17, 12, 2, 0), env: "test" },
      profile,
    );
    expect(value).toMatch(/\d\d:\d\d:\d\d disp {3}perfil/);
    expect(value).toMatch(/\d\d:\d\d:\d\d bench {2}teste/);
    expect(value).toMatch(/\d\d:\d\d:\d\d saude {2}saúde/);
    expect(readSessionTelemetry(value)[0]).toMatchObject({
      device: { cpu: 4 },
      bench: { idx: 50 },
      health: [{ secs: 60, lt_ms: 10 }],
    });
  });
});

describe("pruning the telemetry lines", () => {
  const sizeOf = (log: AuditLog): number =>
    encodeAuditValue(renderAuditLog(log, profile), profile, 0).value.length;

  function recordWithHealth(): AuditLog {
    const healthy = (id: string, label: string): AuditSession =>
      session(id, label, [
        deviceLine,
        benchLine,
        ...Array.from({ length: 300 }, (_, i) => healthLine(60 + i * 60)),
        ...filler(id, 20),
      ]);
    return {
      preamble: [],
      items: [
        healthy("first", "01/03/2026 10:00:00"),
        healthy("middle", "02/03/2026 10:00:00"),
        healthy("prev", "03/03/2026 10:00:00"),
        healthy("latest", "04/03/2026 10:00:00"),
      ],
    };
  }

  it("drops health lines first, from sessions without errors, and keeps the others whole", () => {
    const log = recordWithHealth();
    const without = structuredClone(log);
    for (const item of sessionsOf(without)) {
      if (item.id !== "latest") item.lines = item.lines.filter((line) => !line.includes(" saude "));
    }
    // A budget that only fits once the health lines are gone.
    const budget = sizeOf(without) + 250;
    expect(sizeOf(log)).toBeGreaterThan(budget);
    const { log: pruned, pruned: changed } = pruneAuditLog(log, profile, budget, {
      protectedSessionId: "latest",
    });
    expect(changed).toBe(true);
    const sessions = sessionsOf(pruned);
    expect(sessions.map((s) => s.id)).toEqual(["first", "middle", "prev", "latest"]);
    const [first, middle] = sessions as [AuditSession, AuditSession];
    expect(middle.lines.some((line) => line.includes(" saude "))).toBe(false);
    expect(middle.lines.some((line) => line.includes(" disp "))).toBe(true);
    expect(middle.lines.some((line) => line.includes(" bench "))).toBe(true);
    // Nothing disappears silently: the omission marker counts the lines that left.
    expect(eventCount(middle.lines)).toBe(eventCount((log.items[1] as AuditSession).lines));
    expect(first.lines.some((line) => line.includes(" clique "))).toBe(true);
    // The session that just received the batch keeps its health lines.
    expect(sessions[3]?.lines.filter((line) => line.includes(" saude ")).length).toBe(300);
  });

  it("never takes health lines out of a session that has an error before the clean ones are gone", () => {
    const log = recordWithHealth();
    const withError = sessionsOf(log)[1] as AuditSession;
    withError.lines.push("11:30:00 ERRO   POST /x → 500 (10 ms)");
    withError.errors = 1;
    const withoutAll = structuredClone(log);
    for (const item of sessionsOf(withoutAll)) {
      if (item.errors === 0 && item.id !== "latest")
        item.lines = item.lines.filter((line) => !line.includes(" saude "));
    }
    const { log: pruned } = pruneAuditLog(log, profile, sizeOf(withoutAll) + 250, {
      protectedSessionId: "latest",
    });
    const kept = sessionsOf(pruned).find((s) => s.id === "middle") as AuditSession;
    expect(kept.lines.filter((line) => line.includes(" saude ")).length).toBe(300);
    expect(kept.lines.some((line) => line.includes("ERRO"))).toBe(true);
  });

  it("keeps the device profile, the benchmark and the errors when a session is shrunk", () => {
    const lines = [
      deviceLine,
      benchLine,
      ...filler("x", 60),
      "11:50:00 ERRO   boom",
      ...filler("y", 60),
    ];
    const shrunk = shrinkAuditLines(lines, { head: 0, tail: 2, context: 0, maxErrors: 1 }, profile);
    expect(shrunk).toContain(deviceLine);
    expect(shrunk).toContain(benchLine);
    expect(shrunk.some((line) => line.includes("boom"))).toBe(true);
  });
});
