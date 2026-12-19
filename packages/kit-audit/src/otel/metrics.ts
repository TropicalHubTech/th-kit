/**
 * Optional OpenTelemetry metrics derived from the device telemetry events
 * (`device`, `bench`, `health`). Off by default: nothing here runs, and no
 * instrument is created, unless `metrics: true` is set.
 *
 * Cardinality rule: attributes come only from closed sets (device class,
 * bottleneck verdict) or from a strictly shaped short app version. Session id,
 * user id, resource names, URLs and free text are never attributes.
 */
import {
  parseBenchLine,
  parseDeviceLine,
  parseHealthLine,
  type AuditBatch,
  type AuditEvent,
} from "../core/index.ts";

/** Attribute map used by the metrics: string values only, from closed sets. */
export type OtelMetricAttributes = Record<string, string>;

/** The slice of an OTel `Histogram` this module uses. */
export type OtelHistogram = {
  /** Records one measurement. */
  record: (value: number, attributes?: OtelMetricAttributes) => void;
};

/** The slice of an OTel `Counter` this module uses. */
export type OtelCounter = {
  /** Adds to the counter. */
  add: (value: number, attributes?: OtelMetricAttributes) => void;
};

/** The slice of an OTel `Meter` this module uses (`metrics.getMeter(...)`). */
export type OtelMeter = {
  /** Creates a histogram instrument. */
  createHistogram: (
    name: string,
    options?: { unit?: string; description?: string },
  ) => OtelHistogram;
  /** Creates a counter instrument. */
  createCounter: (name: string, options?: { unit?: string; description?: string }) => OtelCounter;
};

/** Stable instrument names; changing one is a breaking change. */
export const OTEL_METRIC_NAMES = {
  sessions: "audit.device.sessions",
  benchIndex: "audit.bench.index",
  inp: "audit.health.inp",
  longTask: "audit.health.long_task",
  apiCall: "audit.health.api_call",
  heapUsed: "audit.health.heap_used",
} as const;

/** Attribute keys; every value comes from a closed set (see module note). */
export const OTEL_METRIC_ATTRIBUTES = {
  deviceClass: "audit.device.class",
  bottleneck: "audit.bottleneck",
  appVersion: "audit.app.version",
} as const;

const DEVICE_CLASSES = ["A", "B", "C", "D"] as const;
const BOTTLENECKS = ["device", "network", "server", "indeterminate"] as const;
const SHORT_VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/;
const UNKNOWN = "unknown";
const MAX_TRACKED_SESSIONS = 500;
/** Distinct `audit.app.version` values kept when no allow-list is given; later ones read `other`. */
export const MAX_APP_VERSIONS = 20;
const OTHER = "other";

/** Options of the metrics recorder. */
export type MetricsRecorderOptions = {
  /** Versions allowed as `audit.app.version`; any other valid version reads `other`. */
  appVersions?: readonly string[] | undefined;
};

function fromClosedSet<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T | typeof UNKNOWN {
  return allowed.find((item) => item === value) ?? UNKNOWN;
}

function isMeasurement(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

type Instruments = {
  sessions: OtelCounter;
  benchIndex: OtelHistogram;
  inp: OtelHistogram;
  longTask: OtelHistogram;
  apiCall: OtelHistogram;
  heapUsed: OtelHistogram;
};

function createInstruments(meter: OtelMeter): Instruments {
  const ms = (description: string) => ({ unit: "ms", description });
  return {
    sessions: meter.createCounter(OTEL_METRIC_NAMES.sessions, {
      unit: "{session}",
      description: "Sessions that reported a device profile, by device class.",
    }),
    benchIndex: meter.createHistogram(OTEL_METRIC_NAMES.benchIndex, {
      unit: "1",
      description: "CPU benchmark index (100 is the reference machine).",
    }),
    inp: meter.createHistogram(
      OTEL_METRIC_NAMES.inp,
      ms("Interaction latency p75 of each minute window."),
    ),
    longTask: meter.createHistogram(
      OTEL_METRIC_NAMES.longTask,
      ms("Long task p95 duration of each minute window."),
    ),
    apiCall: meter.createHistogram(
      OTEL_METRIC_NAMES.apiCall,
      ms("API call total time p50 of each minute window."),
    ),
    heapUsed: meter.createHistogram(OTEL_METRIC_NAMES.heapUsed, {
      unit: "MBy",
      description: "Highest JS heap in use in each minute window.",
    }),
  };
}

/** Records metrics from device telemetry events. */
export type AuditMetricsRecorder = {
  /** Records the metrics of every `device`, `bench` and `health` event of the batch. Never throws. */
  record: (batch: AuditBatch) => void;
};

/**
 * Creates the instruments on `meter` and returns the recorder. Call it only
 * when metrics are enabled: it is what creates the instruments.
 */
export function createMetricsRecorder(
  meter: OtelMeter,
  recorderOptions: MetricsRecorderOptions = {},
): AuditMetricsRecorder {
  const instruments = createInstruments(meter);
  const allowedVersions = recorderOptions.appVersions
    ? new Set(recorderOptions.appVersions)
    : undefined;
  const seenVersions = new Set<string>();

  /** Bounded label: shape-checked, then on the allow-list or among the first distinct values seen. */
  function versionLabel(value: unknown): string {
    if (typeof value !== "string" || !SHORT_VERSION.test(value)) return UNKNOWN;
    if (allowedVersions) return allowedVersions.has(value) ? value : OTHER;
    if (seenVersions.has(value)) return value;
    if (seenVersions.size >= MAX_APP_VERSIONS) return OTHER;
    seenVersions.add(value);
    return value;
  }
  // Device class by session, so `bench` and `health` get the class of the `device` line.
  const classBySession = new Map<string, string>();

  function rememberClass(sessionId: string, deviceClass: string): void {
    classBySession.delete(sessionId);
    classBySession.set(sessionId, deviceClass);
    if (classBySession.size > MAX_TRACKED_SESSIONS) {
      const oldest = classBySession.keys().next().value;
      if (oldest !== undefined) classBySession.delete(oldest);
    }
  }

  function recordEvent(sessionId: string, event: AuditEvent): void {
    if (event.kind === "device") {
      const profile = parseDeviceLine(event.text);
      if (!profile) return;
      const deviceClass = fromClosedSet(profile.devClass, DEVICE_CLASSES);
      rememberClass(sessionId, deviceClass);
      instruments.sessions.add(1, {
        [OTEL_METRIC_ATTRIBUTES.deviceClass]: deviceClass,
      });
      return;
    }
    const deviceClass = classBySession.get(sessionId) ?? UNKNOWN;
    if (event.kind === "bench") {
      const bench = parseBenchLine(event.text);
      if (bench && isMeasurement(bench.idx)) {
        instruments.benchIndex.record(bench.idx, {
          [OTEL_METRIC_ATTRIBUTES.deviceClass]: deviceClass,
        });
      }
      return;
    }
    if (event.kind !== "health") return;
    const health = parseHealthLine(event.text);
    if (!health) return;
    const attributes: OtelMetricAttributes = {
      [OTEL_METRIC_ATTRIBUTES.deviceClass]: deviceClass,
      [OTEL_METRIC_ATTRIBUTES.bottleneck]: fromClosedSet(health.bn, BOTTLENECKS),
      [OTEL_METRIC_ATTRIBUTES.appVersion]: versionLabel(health.appV),
    };
    const samples: Array<[OtelHistogram, number | undefined]> = [
      [instruments.inp, health.inp75_ms],
      [instruments.longTask, health.ltP95_ms],
      [instruments.apiCall, health.api50_ms],
      [instruments.heapUsed, health.heapPk_mb],
    ];
    for (const [histogram, value] of samples) {
      if (isMeasurement(value)) histogram.record(value, attributes);
    }
  }

  return {
    record(batch) {
      for (const event of batch.events) {
        try {
          recordEvent(batch.sessionId, event);
        } catch {
          // Metrics must never affect delivery of the audit records.
        }
      }
    },
  };
}

/**
 * Loads `@opentelemetry/api` only when asked to and only if installed;
 * resolves to `undefined` when it is not there (the library works without it).
 */
export async function loadDefaultMeter(meterName: string): Promise<OtelMeter | undefined> {
  try {
    const specifier = "@opentelemetry/api";
    const loaded = (await import(specifier)) as {
      metrics?: { getMeter?: (name: string) => OtelMeter };
    };
    return loaded.metrics?.getMeter?.(meterName);
  } catch {
    return undefined;
  }
}
