import { describe, expect, it } from "bun:test";
import type { LogRecord } from "@opentelemetry/api-logs";
import {
  formatBenchLine,
  formatDeviceLine,
  formatHealthLine,
  type AuditBatch,
  type AuditKind,
} from "../core/index.ts";
import { deviceHealthPtBR } from "../core/locale/pt-br.ts";
import {
  createOtelAuditTransport,
  OTEL_METRIC_ATTRIBUTES,
  OTEL_METRIC_NAMES,
  type OtelMeter,
} from "./index.ts";

type Sample = { name: string; value: number; attributes: unknown };

function fakeMeter() {
  const created: string[] = [];
  const samples: Sample[] = [];
  const meter: OtelMeter = {
    createHistogram(name) {
      created.push(name);
      return {
        record: (value, attributes) => void samples.push({ name, value, attributes }),
      };
    },
    createCounter(name) {
      created.push(name);
      return {
        add: (value, attributes) => void samples.push({ name, value, attributes }),
      };
    },
  };
  return { meter, created, samples };
}

function batchOf(lines: Array<[AuditKind, string]>, sessionId = "sess-secret-1"): AuditBatch {
  return {
    sessionId,
    sentAt: 10,
    openedAt: 1,
    userId: "user-secret-7",
    version: "2",
    screen: "",
    events: lines.map(([kind, text], index) => ({
      n: index + 1,
      at: 100 + index,
      kind,
      text,
    })),
  };
}

const logger = { emit: (_record: LogRecord) => undefined };

describe("otel metrics", () => {
  it("stays off by default: no instrument is created", async () => {
    const { meter, created, samples } = fakeMeter();
    const transport = createOtelAuditTransport({ logger, meter });
    await transport.send(
      batchOf([["device", formatDeviceLine({ devClass: "A" }, deviceHealthPtBR)]]),
    );
    expect(created).toEqual([]);
    expect(samples).toEqual([]);
  });

  it("records only closed-set attributes and never leaks identifiers or free text", async () => {
    const { meter, samples } = fakeMeter();
    const transport = createOtelAuditTransport({
      logger,
      meter,
      metrics: true,
    });
    await transport.send(
      batchOf([
        ["device", formatDeviceLine({ devClass: "B" }, deviceHealthPtBR)],
        ["bench", formatBenchLine({ idx: 120 }, deviceHealthPtBR)],
        [
          "health",
          formatHealthLine(
            {
              t0: 0,
              secs: 60,
              appV: "v1.2.3",
              inp75_ms: 180,
              ltP95_ms: 90,
              api50_ms: 300,
              heapPk_mb: 64,
              bn: "server",
              worstTgt: "secret-button",
              worstEv: "click",
            },
            deviceHealthPtBR,
          ),
        ],
      ]),
    );
    expect(samples.map((sample) => sample.name).sort()).toEqual(
      [
        OTEL_METRIC_NAMES.sessions,
        OTEL_METRIC_NAMES.benchIndex,
        OTEL_METRIC_NAMES.inp,
        OTEL_METRIC_NAMES.longTask,
        OTEL_METRIC_NAMES.apiCall,
        OTEL_METRIC_NAMES.heapUsed,
      ].sort(),
    );
    const inp = samples.find((sample) => sample.name === OTEL_METRIC_NAMES.inp);
    expect(inp?.attributes).toEqual({
      [OTEL_METRIC_ATTRIBUTES.deviceClass]: "B",
      [OTEL_METRIC_ATTRIBUTES.bottleneck]: "server",
      [OTEL_METRIC_ATTRIBUTES.appVersion]: "v1.2.3",
    });
    const serialized = JSON.stringify(samples);
    for (const secret of ["sess-secret-1", "user-secret-7", "secret-button", "click"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("maps unexpected values to unknown when absent or outside the closed set", async () => {
    const { meter, samples } = fakeMeter();
    const transport = createOtelAuditTransport({
      logger,
      meter,
      metrics: true,
    });
    await transport.send(batchOf([["health", "resumo da saude inp75_ms=50 bn=hacker"]]));
    expect(samples).toHaveLength(1);
    expect(samples[0]?.attributes).toEqual({
      [OTEL_METRIC_ATTRIBUTES.deviceClass]: "unknown",
      [OTEL_METRIC_ATTRIBUTES.bottleneck]: "unknown",
      [OTEL_METRIC_ATTRIBUTES.appVersion]: "unknown",
    });
  });

  it("bounds the app version label: allow-list or at most 20 distinct values", async () => {
    const healthOf = (version: string): ["health", string] => [
      "health",
      formatHealthLine({ inp75_ms: 50, appV: version }, deviceHealthPtBR),
    ];
    const listed = fakeMeter();
    await createOtelAuditTransport({
      logger,
      meter: listed.meter,
      metrics: true,
      appVersions: ["1.0.0"],
    }).send(batchOf([healthOf("1.0.0"), healthOf("9.9.9")]));
    expect(
      listed.samples.map(
        (s) => (s.attributes as Record<string, string>)[OTEL_METRIC_ATTRIBUTES.appVersion],
      ),
    ).toEqual(["1.0.0", "other"]);

    const open = fakeMeter();
    const transport = createOtelAuditTransport({
      logger,
      meter: open.meter,
      metrics: true,
    });
    const versions = Array.from({ length: 25 }, (_, index) => `1.0.${index}`);
    await transport.send(batchOf(versions.map(healthOf)));
    const labels = new Set(
      open.samples.map(
        (s) => (s.attributes as Record<string, string>)[OTEL_METRIC_ATTRIBUTES.appVersion],
      ),
    );
    expect(labels.size).toBe(21);
    expect(labels.has("other")).toBe(true);
    expect(labels.has("1.0.0")).toBe(true);
  });

  it("a failing meter never breaks log delivery", async () => {
    const emitted: LogRecord[] = [];
    const transport = createOtelAuditTransport({
      logger: { emit: (record) => void emitted.push(record) },
      metrics: true,
      meter: {
        createHistogram: () => ({
          record: () => {
            throw new Error("boom");
          },
        }),
        createCounter: () => ({
          add: () => {
            throw new Error("boom");
          },
        }),
      },
    });
    const result = await transport.send(batchOf([["health", "resumo da saude inp75_ms=50"]]));
    expect(result).toEqual({ ok: true });
    expect(emitted).toHaveLength(1);
  });
});
