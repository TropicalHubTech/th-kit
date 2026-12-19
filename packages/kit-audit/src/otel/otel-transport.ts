/**
 * OpenTelemetry transport: each audit event becomes one log record. Fire and
 * forget: OTel has no idempotent write, so a failure is not retried (a retry
 * would duplicate records). Order `n` travels as an attribute only; the
 * "N events did not arrive" check does not exist here.
 */
import type { LogRecord } from "@opentelemetry/api-logs";
import type { AuditBatch, AuditEvent, AuditTransport } from "../core/index.ts";
import {
  createMetricsRecorder,
  loadDefaultMeter,
  type AuditMetricsRecorder,
  type OtelMeter,
} from "./metrics.ts";

/** The slice of an OTel `Logger` this transport uses. */
export type OtelLogger = {
  /** Emits one OTel log record. */
  emit: (record: LogRecord) => void;
};

/** Options of `createOtelAuditTransport`. */
export type OtelAuditTransportOptions = {
  /** OTel logger that receives one record per event (`logs.getLogger(...)`). Required. */
  logger: OtelLogger;
  /** Also export OTel metrics from `device`, `bench` and `health` events. Default: `false` (no instrument is created). */
  metrics?: boolean;
  /** Meter for the metrics (`metrics.getMeter(...)`). Default: `@opentelemetry/api` loaded on demand, if installed; without it the metrics stay off. */
  meter?: OtelMeter;
  /** Allow-list of `audit.app.version` values; any other version reads `other`. Without it, at most 20 distinct versions are kept and the rest read `other` (bounds metric cardinality). */
  appVersions?: string[];
};

// Values of OTel `SeverityNumber`, kept literal so no runtime import is needed.
const SEVERITY = {
  info: { number: 9, text: "INFO" },
  warn: { number: 13, text: "WARN" },
  error: { number: 17, text: "ERROR" },
} as const;

const REQUEST_ID_IN_TEXT = /· req ([A-Za-z0-9_.-]{1,64})/;

function severityOf(kind: AuditEvent["kind"]) {
  if (kind === "error") return SEVERITY.error;
  if (kind === "warn") return SEVERITY.warn;
  return SEVERITY.info;
}

/**
 * Maps one audit event to an OTel log record: severity from the event kind,
 * the event text as body, and session, order, kind, user id, version, source
 * and request id as attributes. Never includes request bodies or tokens.
 */
export function toOtelLogRecord(batch: AuditBatch, event: AuditEvent): LogRecord {
  const severity = severityOf(event.kind);
  const requestId = REQUEST_ID_IN_TEXT.exec(event.text)?.[1];
  return {
    timestamp: event.at,
    severityNumber: severity.number,
    severityText: severity.text,
    body: event.text,
    attributes: {
      "session.id": batch.sessionId,
      "audit.n": event.n,
      "audit.kind": event.kind,
      "audit.user_id": batch.userId,
      "audit.version": batch.version,
      "audit.source": batch.source ?? "browser",
      ...(requestId ? { "audit.request_id": requestId } : {}),
    },
  };
}

/**
 * Creates a transport that emits each audit event as one OTel log record.
 * Fire and forget: a failure resolves as `{ ok: false, retry: false }` and is
 * not retried, since OTel has no idempotent write.
 *
 * @example
 * import { logs } from '@opentelemetry/api-logs'
 *
 * const transport = createOtelAuditTransport({
 *   logger: logs.getLogger('audit')
 * })
 * await transport.send(batch)
 */
export function createOtelAuditTransport(options: OtelAuditTransportOptions): AuditTransport {
  let recorder: Promise<AuditMetricsRecorder | undefined> | undefined;
  function metricsRecorder() {
    recorder ??= (async () => {
      try {
        const meter = options.meter ?? (await loadDefaultMeter("th-audit"));
        return meter
          ? createMetricsRecorder(meter, { appVersions: options.appVersions })
          : undefined;
      } catch {
        return undefined;
      }
    })();
    return recorder;
  }
  return {
    async send(batch) {
      try {
        for (const event of batch.events) {
          options.logger.emit(toOtelLogRecord(batch, event));
        }
      } catch {
        return { ok: false, retry: false };
      }
      if (options.metrics === true) (await metricsRecorder())?.record(batch);
      return { ok: true };
    },
  };
}
