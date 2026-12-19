# OpenTelemetry

`@tropicalhub/kit-audit/otel` sends each audit event as an OpenTelemetry log record and, optionally, exports metrics derived from the opt-in device telemetry.

Needs `@opentelemetry/api-logs` (`>=0.200.0`) installed: you call `logs.getLogger(...)` with it, and the record type comes from it. `@opentelemetry/api` (`>=1.9.0`) is needed only for metrics, and only if you do not pass your own `meter`. The OpenTelemetry SDK, processors and exporters (OTLP and friends) are yours to install. Use it on a server (Node), as the transport that `/node` or the route of `/next` delivers to.

Do not use it when you need guaranteed order, retries or the "N eventos não chegaram" check: OpenTelemetry has no idempotent write. Use `/hubspot` for that.

## Minimal use

```ts
import { logs } from "@opentelemetry/api-logs";
import { createOtelAuditTransport } from "@tropicalhub/kit-audit/otel";
import { createServerAudit } from "@tropicalhub/kit-audit/node";

// Register your SDK LoggerProvider first (logs.setGlobalLoggerProvider(provider)).
// Without a provider, getLogger returns a no-op and every record disappears without an error.
export const transport = createOtelAuditTransport({ logger: logs.getLogger("th-audit") });

export const serverAudit = createServerAudit({
  version: "1.0.0",
  resolveTransport: () => transport,
});
```

Create the transport once at module scope and share the instance with the server audit and with the route that receives browser batches (`createAuditRouteHandler({ transport })` from `/next`).

With the SDK (`@opentelemetry/sdk-logs` 3.x), the processor takes an options object, not the exporter itself. The 2.x form `new SimpleLogRecordProcessor(exporter)` fails the type check in 3.x and drops every record without an error at run time:

```ts
import { logs } from "@opentelemetry/api-logs";
import {
  InMemoryLogRecordExporter,
  LoggerProvider,
  SimpleLogRecordProcessor,
} from "@opentelemetry/sdk-logs";
import { createOtelAuditTransport } from "@tropicalhub/kit-audit/otel";

const exporter = new InMemoryLogRecordExporter(); // in production: an OTLP exporter behind a BatchLogRecordProcessor({ exporter })
const provider = new LoggerProvider({ processors: [new SimpleLogRecordProcessor({ exporter })] });
logs.setGlobalLoggerProvider(provider);

export const transport = createOtelAuditTransport({ logger: logs.getLogger("th-audit") });
```

If your mix of `api-logs` and `sdk-logs` versions makes the compiler complain about the logger, cast at that one call: `provider.getLogger("th-audit") as unknown as OtelLogger`.

## Options

| Option        | Default   | What it does                                                                                                                                                                       |
| ------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `logger`      | required  | Any object with `emit(record)` (`OtelLogger`), usually `logs.getLogger(...)`. Only that slice of the `Logger` is used.                                                             |
| `metrics`     | `false`   | Turns on the device-health metrics. While off, no instrument is created.                                                                                                           |
| `meter`       | automatic | Any object with `createHistogram` and `createCounter` (`OtelMeter`). Without it, `@opentelemetry/api` is loaded on demand if installed; if not, metrics stay off without an error. |
| `appVersions` | none      | Allow-list for the `audit.app.version` attribute; other versions read `other`. Without a list the first 20 distinct versions are kept and later ones read `other`.                 |

## The log record

`toOtelLogRecord(batch, event)` converts one event without emitting it (useful for tests or a custom pipeline). Observed output:

```json
{
  "timestamp": 1700000000000,
  "severityNumber": 17,
  "severityText": "ERROR",
  "body": "GET /orders → 500 · req abc-123",
  "attributes": {
    "session.id": "sess-abc123",
    "audit.n": 1,
    "audit.kind": "error",
    "audit.user_id": "<declared user id>",
    "audit.version": "1.4.0",
    "audit.source": "node",
    "audit.request_id": "abc-123"
  }
}
```

- `timestamp` is the event time in epoch milliseconds; `body` is the event text.
- Severity: `error` is `ERROR` (17), `warn` is `WARN` (13), every other kind is `INFO` (9).
- `audit.source` is `browser` unless the batch says `node`. The server half of a session has the id `<browser id>-srv`.
- `audit.request_id` is present only when the text contains `· req <id>` (1 to 64 characters of `A-Za-z0-9_.-`). Other formats are not extracted.
- `send` emits every event of the batch, then records metrics. A failure in metrics never affects log delivery.

## Metrics (only with `metrics: true`)

```ts
import { logs } from "@opentelemetry/api-logs";
import { metrics } from "@opentelemetry/api";
import { createOtelAuditTransport } from "@tropicalhub/kit-audit/otel";

export const transport = createOtelAuditTransport({
  logger: logs.getLogger("th-audit"),
  metrics: true,
  meter: metrics.getMeter("th-audit"), // pass it explicitly
  appVersions: ["1.4.0", "1.5.0"], // any other version is labelled "other"
});
```

| Instrument               | Type      | Unit        | Source line and field                              |
| ------------------------ | --------- | ----------- | -------------------------------------------------- |
| `audit.device.sessions`  | counter   | `{session}` | one per `device` line, by device class             |
| `audit.bench.index`      | histogram | `1`         | `bench` line, `idx` (100 is the reference machine) |
| `audit.health.inp`       | histogram | `ms`        | `health` line, `inp75_ms`                          |
| `audit.health.long_task` | histogram | `ms`        | `health` line, `ltP95_ms`                          |
| `audit.health.api_call`  | histogram | `ms`        | `health` line, `api50_ms`                          |
| `audit.health.heap_used` | histogram | `MBy`       | `health` line, `heapPk_mb`                         |

The names are exported as `OTEL_METRIC_NAMES` and the attribute keys as `OTEL_METRIC_ATTRIBUTES`. Each histogram gets one sample per minute window (an already summarized percentile), not one per raw event. Values that are not finite non-negative numbers are skipped. The metrics read the `device`, `bench` and `health` lines written by the browser's device module, so enable it on the screen only after this server is deployed (`device-health.md`).

Attributes come only from closed sets. A user id, session id, resource name, URL or free text is never a metric attribute, and you must not add one.

| Attribute            | Values                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `audit.device.class` | `A`, `B`, `C`, `D`, `unknown`                                                                 |
| `audit.bottleneck`   | `device`, `network`, `server`, `indeterminate`, `unknown`                                     |
| `audit.app.version`  | an allow-listed version, a short valid version among the first 20 seen, `other`, or `unknown` |

`unknown` means the value is missing or not a short version string (`^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$`). With `appVersions: ["1.4.0"]`, a health line of version `9.9.9` is labelled `other`.

## Behavior and pitfalls

- Fire and forget. If `emit` throws, `send` resolves `{ ok: false, retry: false }`: the batch is dropped and never retried, because a retry would duplicate records. Log it on your side if you need to know. If delivery matters, also use a durable transport.
- No ordering guarantee and no gap detection. The order number travels only as `audit.n`: sort by `audit.n` inside one `session.id` in your backend, and accept that a missing `n` is a lost event that nothing will announce.
- No provider, no logs. `logs.getLogger` without a registered `LoggerProvider` is a no-op, and `send` still answers `{ ok: true }`. Register the SDK provider before creating the logger. A meter without a registered `MeterProvider` is also a no-op.
- Silent metrics. With `metrics: true` and no `meter`, the transport loads `@opentelemetry/api` through a computed dynamic import. If the package is missing, or a bundler did not include it, metrics stay off without an error and logs still flow. Pass `meter` explicitly.
- One transport instance only. The device class of a session comes from its `device` line, remembered in memory per instance (up to 500 sessions). A `bench` or `health` line that reaches another instance reads class `unknown`, and many transports create the instruments many times.
- Privacy. The transport does not clean text: it arrives clean from the recorder, so never combine this destination with `sanitizeText: false`. The default redactor covers e-mail, CPF, CNPJ and Brazilian phone numbers; names and free text pass.
- Every record carries `audit.user_id` and the event text to whatever backend the collector feeds, usually a third party. `userId` is declared by the screen and never verified, and in some apps it is an e-mail or a document number. Send a stable pseudonymous id from the screen, or drop the attribute in a collector processor. Decide who reads the backend and for how long data stays.

## Testing

The transport takes structural fakes, so no SDK is needed:

```ts
import type { LogRecord } from "@opentelemetry/api-logs";
import {
  createOtelAuditTransport,
  type OtelLogger,
  type OtelMeter,
} from "@tropicalhub/kit-audit/otel";

const records: LogRecord[] = [];
const samples: Array<{ name: string; value: number; attributes: unknown }> = [];
const logger: OtelLogger = { emit: (record) => void records.push(record) };
const meter: OtelMeter = {
  createHistogram: (name) => ({
    record: (value, attributes) => void samples.push({ name, value, attributes }),
  }),
  createCounter: (name) => ({
    add: (value, attributes) => void samples.push({ name, value, attributes }),
  }),
};

const transport = createOtelAuditTransport({
  logger,
  meter,
  metrics: true,
  appVersions: ["1.4.0"],
});

await transport.send({
  sessionId: "sess-abc123",
  sentAt: 2,
  openedAt: 1,
  userId: "7",
  version: "1.4.0",
  screen: "",
  events: [{ n: 1, at: 1_700_000_000_000, kind: "error", text: "boom · req abc-1" }],
});
// records[0].severityText is "ERROR"; records[0].attributes?.["audit.request_id"] is "abc-1"
```

- To test metrics, send `device` and `health` events written with `formatDeviceLine` and `formatHealthLine` from `@tropicalhub/kit-audit`, with the `deviceHealthPtBR` locale from `@tropicalhub/kit-audit/locale/pt-br`.
- A logger whose `emit` throws gives `{ ok: false, retry: false }`.
