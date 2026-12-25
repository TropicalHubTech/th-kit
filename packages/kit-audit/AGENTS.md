# @tropicalhub/kit-audit

Records what people do on a screen and what the server answers, as a timeline per session: clicks, edits, calls, errors, navigation and the health of the device. One package; each environment is a subpath. What to audit, the labels of your fields and who may read the record stay in the application. No dependency.

## Subpaths

| Subpath            | What it has                                                                      | Needs installed                                   | Guide              |
| ------------------ | -------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------ |
| `.`                | events, recorder, batching, redaction, sampling, mutation auditor, device health | nothing                                           | [core][core]       |
| `/browser`         | clicks, errors, navigation, `fetch` and XHR capture, HTTP transport, device data | nothing                                           | [browser][browser] |
| `/react`           | `AuditProvider`, `useAudit`                                                      | `react` 18 or later                               | [react][react]     |
| `/solid`           | `createAudit`, `AuditProvider`, error boundary, mutation auditor                 | `solid-js` 1.9                                    | [solid][solid]     |
| `/node`            | HTTP middleware and outgoing calls                                               | nothing                                           | [node][node]       |
| `/next`            | route handler, `/next/instrumentation`                                           | `next` 14 or later                                | [next][next]       |
| `/hubspot`         | keeps the record in a property of a HubSpot object, and reads it                 | nothing                                           | [hubspot][hubspot] |
| `/file`            | NDJSON file and stdout                                                           | nothing                                           | [file][file]       |
| `/otel`            | OpenTelemetry log records and metrics                                            | `@opentelemetry/api-logs`, and `/api` for metrics | [otel][otel]       |
| `/cli`             | the `th-audit` command as a function                                             | nothing                                           | [cli][cli]         |
| `/locale/pt-br`    | the Brazilian Portuguese texts                                                   | nothing                                           | [core][core]       |
| `/testing`         | fake clock and a transport that collects                                         | nothing                                           | [core][core]       |
| `/browser/testing` | `createTestAudit` for code that uses the audit                                   | nothing                                           | [browser][browser] |
| `/solid/testing`   | the same, with a provider                                                        | `solid-js` 1.9                                    | [solid][solid]     |

[core]: skills/tropicalhub-kit-audit/references/core.md
[browser]: skills/tropicalhub-kit-audit/references/browser.md
[react]: skills/tropicalhub-kit-audit/references/react.md
[solid]: skills/tropicalhub-kit-audit/references/solid.md
[node]: skills/tropicalhub-kit-audit/references/node.md
[next]: skills/tropicalhub-kit-audit/references/next.md
[hubspot]: skills/tropicalhub-kit-audit/references/hubspot.md
[file]: skills/tropicalhub-kit-audit/references/file.md
[otel]: skills/tropicalhub-kit-audit/references/otel.md
[cli]: skills/tropicalhub-kit-audit/references/cli.md

Also: [device health](skills/tropicalhub-kit-audit/references/device-health.md), [operations and recipes](skills/tropicalhub-kit-audit/references/operations.md), [moving from `@tropicalhub/audit-*`](skills/tropicalhub-kit-audit/references/migration.md). `th-audit guide <area>` prints the guide of the installed version.

## Minimal use

```tsx
import { createHttpTransport } from "@tropicalhub/kit-audit/browser";
import { AuditProvider } from "@tropicalhub/kit-audit/react";

export const Screen = ({ objectId }: { objectId: string }) => (
  <AuditProvider
    restartKey={objectId}
    options={{
      userId: () => currentUser.id,
      version: "1.0.0",
      transport: createHttpTransport({ url: `/api/audit/${objectId}` }),
      ignoreUrl: (url) => url.includes("/api/audit/"),
    }}
  >
    <Editor />
  </AuditProvider>
);
```

```ts
import {
  createAuditHandler,
  createHubspotAuditAppender,
  createHubspotClient,
} from "@tropicalhub/kit-audit/hubspot";

const client = createHubspotClient({ token: process.env.HUBSPOT_ACCESS_TOKEN! });
const handle = createAuditHandler(createHubspotAuditAppender({ request: client.request }));
// POST /api/audit/:id
const { status, json } = await handle(objectId, body);
```

## Rules that always hold

1. A password, a token, the value of a body and a query are never recorded: only the method, the path, the names of the fields and the status.
2. The audit never throws into the screen or the server, and never audits itself: give `ignoreUrl` the address of its own route.
3. Any text is redacted of e-mails, phones, Brazilian documents and secrets (the query and the opaque parts of an address, tokens, keys, `password=x`) before it is cut. The value of an edited field is recorded, up to 40 characters, unless you name the field in `redactedFields` or its scope in `redactedScopes`: then only filled or empty. Name every field that holds personal data. Turning the redaction off is a decision of the project.
4. `userId` is what the screen says. It proves nothing about who the person is.
5. Opening the screen again opens another session and never erases the one before. What is lost or pruned leaves a line that says so.
6. The labels of the stored record are Portuguese (`clique`, `edita`, `ERRO`). They are the format of data that already exists: do not translate them.
7. Browser code imports only `.`, `/browser`, `/react`, `/solid`, `/locale/*` and the `testing` ones. The others use Node.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-audit`

- `function activeMutationAuditor(): MutationAuditor | null`: The auditor installed by `installMutationAuditor`, or `null` when none is.
- `function aggregateActions(`: Aggregates named spans into at most `max` actions: p75 of the duration per name and the count, the slowest p75 first (ties by name).
- `type AlertRuleOverrides`: Overrides of `AlertRules`: each rule is merged over the default one.
- `type AlertRules`: Rules and limits of `evaluateAlerts`; each rule can be switched off with `enabled: false`.
- `type AlertSample`: A summary and the session it belongs to, in time order.
- `type AlertSeverity`: Severity of an alert.
- `function applyRecordingMode(summary: HealthSummary, mode: RecordingMode): HealthSummary`: Restricts a summary to the `base` keys when the mode is `base`; `full` returns it as is.
- `const AUDIT_BUSY_THRESHOLD`: Number of buffered events that brings the next batch forward (`AUDIT_TIMING.busyFlushDelayMs`).
- `const AUDIT_KINDS: readonly AuditKind[]`: Every `AuditKind` value, for validation and iteration.
- `const AUDIT_LIMITS`: Size limits of events, buffer and batches (characters and counts, not bytes).
- `const AUDIT_SCHEMA_VERSION`: Version of the batch contract.
- `const AUDIT_TIMING`: Delays and intervals of the recorder, all in milliseconds.
- `const AUDIT_VERSION`: Version of the package in this bundle; compare it with the installed one when a stale development cache is suspected.
- `function auditActive(): boolean`: Whether a sink is installed; lets callers skip building expensive text.
- `type AuditBatch`: What the screen (or the server) sends to the destination: new events of one session.
- `type AuditBufferState`: Mutable state of the event buffer, shared by `trimBuffer` and `takeEvents`.
- `type AuditBurstOptions`: Options of `createBurst`; timers may be overridden (see `AuditTimers`).
- `type AuditedRequest`: A finished HTTP call, as reported by an adapter.
- `type AuditEvent`: A fact of the session, already as a human sentence.
- `type AuditKind`: Category of an audit event; decides how it is grouped, repeated and flushed.
- `type AuditLocale`: Every sentence the core writes comes from a locale: the core itself has no language.
- `type AuditRecorder`: A running session recorder, as returned by `createAuditRecorder`.
- `type AuditRecorderOptions`: Options of `createAuditRecorder`; timers may be overridden (see `AuditTimers`).
- `type AuditSendResult`: What a destination answers to a send: accepted, worth retrying, or refused.
- `type AuditSink`: Function that receives what the app reports to the audit: a kind, a text and an optional epoch-millisecond time.
- `type AuditTimers`: Injectable time: tests drive a fake clock, adapters use the real one.
- `type AuditTransport`: A destination of audit batches; implement it to send events anywhere.
- `const BASE_HEALTH_KEYS: ReadonlySet<keyof HealthSummary>`: Keys kept when the recording mode is `base`.
- `const BASELINE_METRICS`: Metrics that have a baseline.
- `const BASELINE_MIN_SAMPLES`: Smallest number of samples for a metric to have a baseline.
- `type BaselineDeviation`: Result of `deviationFromBaseline`.
- `type BaselineMetric`: Name of a metric with a baseline.
- `const BENCH_FIELDS: Readonly<Record<keyof BenchResult, FieldSpec>>`: Bench keys in the order they are written.
- `const BENCH_MIN_INTERVAL_MS`: Smallest wait between two benchmarks, in ms (once an hour).
- `const BENCH_REFERENCE_MS`: Time, in ms, the benchmark takes on the reference machine; its score is 100.
- `type BenchDrift`: Result of `detectBenchDrift`.
- `type BenchDriftOptions`: Limits of `detectBenchDrift` and `shouldRunBench`.
- `type BenchResult`: CPU benchmark of the session (`bench` line).
- `type BenchRun`: One benchmark run of the session.
- `type Bottleneck`: Who is slowing the screen down.
- `type BottleneckResult`: Verdict of `classifyBottleneck`.
- `type BottleneckThresholds`: Limits of `classifyBottleneck`.
- `const CAPPED_MEMORY_CONFIDENCE_FACTOR`: Share of the memory weight that still counts for the confidence when the value is at the browser's ceiling (it only proves "at least").
- `type ClassCuts`: Lower bounds of the A, B and C classes for a metric where higher is better; below `c` is D.
- `function classifyBottleneck(`: Judges one window.
- `function classifyDevice(`: Classifies the device from the signals that exist: each becomes a tier (A 0, B 1, C 2, D 3), the weighted mean is rounded to the nearest tier (`< 0.5` A, `< 1.5` B, `< 2.5` C, else D).
- `function classifyHttpStatus(status: number): AuditSendResult`: Maps an HTTP status to a send result: 2xx ok, 404/405 fatal (the recorder stops), 408/429/5xx retryable (except 500/502), anything else refused.
- `function cleanToken(value: unknown, max: number`: Makes a text safe for a value: only `A-Z a-z 0-9 .
- `function clipAuditText(`: Turns any value into one-line text without control characters, capped with an ellipsis.
- `const COLLECTION_ALL`: `coleta=all` stands for every group that `allGroups` turns on (everything except the explicit opt-ins in `EXPLICIT_COLLECTION_GROUPS`).
- `const COLLECTION_ALL_GROUPS: readonly string[]`: The groups `all` stands for.
- `const COLLECTION_GROUP_NAMES: readonly string[]`: Short stable names of the collection groups written in `coleta`, in the order of the groups of the browser collector.
- `function compactCollection(names: readonly string[]): string[]`: Replaces the groups covered by `all` with the single word, keeping the extras (`all,sonda`).
- `function compareVersions(`: Groups summaries by `appV` (those without a version are left out) and compares each version with the previous one by INP p75, blocked time per minute, fps and the share of windows blamed on the device.
- `function computeBenchIndex(`: Normalized benchmark score: `reference / median(runs) * 100`, so 100 is the reference machine and higher is faster.
- `type ConsoleTransportOptions`: Options of `createConsoleTransport`.
- `function costPerRows(samples: readonly RowSample[]): RowBandCost[]`: Blocked ms per 100 rows for each band of rows.
- `type CpuPressure`: State of the Compute Pressure API for the CPU: the same four words the browser uses.
- `function createAuditRecorder(options: AuditRecorderOptions): AuditRecorder`: Creates the session recorder: buffers events, redacts them, and sends them in batches to the transport with retry and no duplicates.
- `function createBurst(options: AuditBurstOptions)`: Creates a burst summarizer: `add` collects changes and a single summary is recorded after `quietMs` of silence, or sooner if it grows too much.
- `function createConsoleTransport(options: ConsoleTransportOptions`: Creates a transport that prints each event to the console and sends nothing anywhere; each event prints once even if its batch is resent.
- `function createEditCoalescer(options: EditCoalescerOptions)`: Creates a coalescer that merges typing in one field into a single edit.
- `function createMinuteAggregator(options: MinuteAggregatorOptions): MinuteAggregator`: Creates the per-minute aggregator.
- `function createMutationAuditor(options: MutationAuditorOptions)`: Creates the auditor that turns document store changes into audit events: edits by the user, summaries of server returns and line additions/removals.
- `function createSystemTimers(): AuditTimers`: Creates timers backed by the real clock (`Date.now`, `setTimeout`, `clearTimeout`).
- `function createTextRedactor(options: RedactOptions`: Builds a `sanitizeText` function that replaces e-mail, CPF, CNPJ and Brazilian phone numbers, secrets (and any custom rule) with placeholders.
- `type Culprit`: A script that weighed on the screen across summaries.
- `function decodeField(text: string, spec: FieldSpec): unknown`: Reads one written value back; `undefined` when it does not fit the spec.
- `function decodePairs(`: Reads the known pairs of a line; the first occurrence of a key wins; the sentence is ignored.
- `const DEFAULT_DEVIATION_Z`: Robust z-score from which a window is "worse than usual" (Iglewicz and Hoaglin).
- `const DEFAULT_SLOW_READ_MS`: Duration in milliseconds above which a successful read is recorded (4000).
- `const defaultAlertRules: AlertRules`: Defaults: INP p75 above 500 ms in 3 sessions (critical at 2x); more than 6000 ms/min blocked over 3 windows (critical at 15000); heap growing at 3 MB/min or more over 5 windows (critical when the peak is at 80% of the li
- `const defaultBottleneckThresholds: BottleneckThresholds`: Default limits, see the table in `docs/device-health.md`.
- `const defaultDeviceClassThresholds: DeviceClassThresholds`: Default limits: 8/4/2 cores, 8/4/2 GB, bench 150/80/40; weights 1/1/3/1.
- `const defaultVersionCompareThresholds: VersionCompareThresholds`: Default: INP 20 ms and 15%, blocked 500 ms/min and 20%, fps 3 and 10%, device share 10 points; 3 windows per version.
- `function degradeHealthSummary(`: Removes the least valuable fields, in `HEALTH_DROP_ORDER`, until the line fits `maxChars`, and marks `degraded=<reason>`.
- `type DegradeOptions`: Options of `degradeHealthSummary`.
- `type DeprecatedRemovalMode`: Deprecated spellings of `RemovalMode`, still accepted and normalized (a dev-only warning names the new value).
- `function describeLine(`: Describes a line of a document as `line 3 (code 100234)`; the position is `-1` when unknown.
- `function describePresence(value: unknown, locale: AuditLocale): string`: The personal-data policy: "filled" or "empty", never the value.
- `function describeRequest(`: Decides whether a call enters the record and writes its sentence; returns `null` for ignored paths and for fast successful reads.
- `function detectBenchDrift(`: Compares the last run with the median of the earlier ones.
- `function deviationFromBaseline(`: Compares a window with the user's own baseline using the robust z-score (median and MAD, so a few bad minutes do not distort "normal").
- `const DEVICE_FIELDS: Readonly<Record<keyof DeviceProfile, FieldSpec>>`: Device keys in the order they are written.
- `const DEVICE_LINE_MAX_CHARS`: Characters of a device line the format promises never to exceed.
- `type DeviceClassInput`: Signals of `classifyDevice`; every one is optional.
- `type DeviceClassLetter`: Letter of the device class: `A` fastest, `D` slowest.
- `type DeviceClassResult`: Class and how much it can be trusted.
- `type DeviceClassThresholds`: Limits and weights used by `classifyDevice`.
- `type DeviceHealthLocale`: Opening sentences of the device telemetry lines (`formatDeviceLine`, `formatBenchLine`, `formatHealthLine`); they carry no `=`.
- `type DeviceLineOptions`: Options of `formatDeviceLine`.
- `type DeviceProfile`: Static profile of the device, written once per session (`device` line).
- `function diffFields(`: Lists the fields of `patch` whose value differs from `before`, formatted for the record.
- `function distribution(values: readonly unknown[]): Distribution | undefined`: Summarizes a series; `undefined` when it has no finite value.
- `type Distribution`: Count, p50, p75, p95 and max of a series.
- `function dropCovered(pending: AuditBatch | null, sent: AuditBatch): AuditBatch | null`: A send finished: forget only the events it carried.
- `type EditCoalescer`: The object returned by `createEditCoalescer`.
- `type EditCoalescerOptions`: Options of `createEditCoalescer`; timers may be overridden (see `AuditTimers`).
- `function encodeField(value: unknown, spec: FieldSpec): string | undefined`: Value of one field as written, or `undefined` when it must be omitted.
- `function encodePairs(`: The `key=value` pairs of an object, in the order of `fields`; unknown keys and empty values are left out.
- `function evaluateAlerts(`: Evaluates the rules over summaries in time order.
- `function expandCollection(names: readonly string[]): string[]`: Opens `all` back into the groups it stands for; any other list comes back as it is.
- `const EXPLICIT_COLLECTION_GROUPS: readonly string[]`: Groups that only an explicit `groups.x: true` turns on: `allGroups` never does, so `all` never stands for them.
- `type FieldChange`: One changed field, with both values already formatted (and redacted when needed).
- `type FieldDiffOptions`: Options of `diffFields`.
- `type FieldSpec`: How one key is written and read.
- `type FieldType`: Type of a field on the wire.
- `function finiteNumbers(values: readonly unknown[]): number[]`: Keeps only finite numbers (`NaN`, `Infinity` and non-numbers are dropped).
- `function formatAuditValue(`: Formats a value as it appears in the record: empty is the locale's "empty", booleans and numbers use the locale words, and text is quoted and cut.
- `function formatBenchLine(result: BenchResult, locale: DeviceHealthLocale): string`: Writes the benchmark as event text.
- `function formatDeviceLine(`: Writes the device profile as event text: the locale sentence and `key=value` pairs.
- `function formatHealthLine(`: Writes the per-minute summary as event text, degrading it with `degradeHealthSummary` so the line never exceeds `maxChars` (default 300).
- `function formatHealthLines(`: Writes the per-minute summary as one or two `health` lines, never longer than `maxChars` (default 300) each.
- `function formatLoadLine(`: Writes the initial load as a `health` line marked `phase=load`: the sentence and `key=value` pairs, never longer than `maxChars` (default 300).
- `type GpuClass`: Kind of graphics adapter, reduced from the renderer text.
- `const HEALTH_DROP_ORDER: ReadonlyArray<keyof HealthSummary>`: Fields in the order they are removed when the line is too long: the first entry is the least valuable.
- `const HEALTH_FIELDS: Readonly<Record<keyof HealthSummary, FieldSpec>>`: Health keys in the order they are written.
- `const HEALTH_LINE_MAX_CHARS`: Characters of a health line (sentence and pairs) that the format promises never to exceed.
- `type HealthAlert`: What `evaluateAlerts` hands back; the library only evaluates, the caller decides where it goes.
- `type HealthMore`: Continuation of a minute window: the fields that did not fit its `health` line, written as a second `health` line marked `phase=more` with the same `t0`.
- `type HealthSummary`: Per-minute summary (`health` line).
- `function heapHeadroomOf(`: Room left in the heap at the worst point of a window, percent.
- `function installAuditSink(next: AuditSink): ()`: Installs the sink that receives every `recordAudit` call and returns the function that removes it (only if it is still the same one).
- `function installMutationAuditor(auditor: MutationAuditor): ()`: Connects the auditor to the store calls; returns who disconnects it.
- `function isSessionSampled(seed: string, rate: number | undefined): boolean`: Whether a session is kept.
- `function isValidCnpj(value: string): boolean`: Whether the value is a CNPJ, of digits or with letters, with valid check digits (punctuation ignored, repeated digits refused).
- `function isValidCpf(value: string): boolean`: Whether the value has 11 digits with valid CPF check digits (punctuation ignored, repeated digits refused).
- `function joinLine(sentence: string, pairs: ReadonlyMap<string, string>): string`: Joins a sentence and pairs into the text of an event.
- `function linearSlope(points: ReadonlyArray<readonly [number, number]>): number | undefined`: Least-squares slope of `y` over `x`; `undefined` with fewer than 2 points or no spread in `x`.
- `type LineFields`: Names of the item fields the audit reads; each defaults to its own name (`code`, `description`, `quantity`, `price`).
- `const LOAD_FIELDS: Readonly<Record<keyof LoadSummary | "phase", FieldSpec>>`: Load keys in the order they are written; `phase` marks the line as the initial load.
- `const LOAD_LINE_MAX_CHARS`: Characters of the initial-load line the format promises never to exceed.
- `type LoadSummary`: Initial page load, written once per session as a `health` line marked `phase=load` (it is not a minute window: it has no `t0` and no `secs`).
- `function maskOpaqueSegments(path: string): string`: Replaces opaque segments of a path (ids and tokens) by a fixed placeholder.
- `function median(values: readonly unknown[]): number | undefined`: True median (mean of the two middle values for an even count); `undefined` when empty.
- `function medianAbsoluteDeviation(`: Median absolute deviation around `center` (the median by default); `undefined` when empty.
- `type MemoryPressure`: Memory pressure state when the browser reports it.
- `function mergeHealthMore(`: Puts the continuation lines back into their windows: each `HealthMore` fills `loafTop` and `actions` of the summary with the same `t0` that lacks them.
- `type MetricBaseline`: Median, MAD and sample count of one metric.
- `type MetricDeviation`: How far a metric is from the usual.
- `function metricOf(summary: HealthSummary, metric: BaselineMetric): number | undefined`: Value of a metric in one summary.
- `type MinuteAggregator`: The collector side of the module: feed samples, close a window every minute.
- `type MinuteAggregatorOptions`: Options of `createMinuteAggregator`.
- `const MORE_FIELDS: Readonly<Record<keyof HealthMore | "phase", FieldSpec>>`: Keys of the continuation line, in the order they are written: the mark and the window key come first.
- `type MutationAuditor`: The object returned by `createMutationAuditor`.
- `type MutationAuditorOptions`: Options of `createMutationAuditor`; timers may be overridden (see `AuditTimers`).
- `type MutationSource`: Where a change came from: the user (`local`) or the server (`remote`).
- `type NamedCount`: A named count: a report id (`name`) and how many times it happened in the window (`n`).
- `type NamedTiming`: A named timing: a script (`name` and `ms`) or a named action (`name`, p75 `ms` and `n` runs).
- `function normalizeRemovalMode(how: RemovalMode | DeprecatedRemovalMode): RemovalMode`: Maps a deprecated `how` to the current value; warns once per value, only outside production.
- `type ObservedSignal`: Signals the collector can declare as watched, so a quiet minute reads as zero and not as "unknown".
- `function parseBenchLine(text: string): BenchResult | null`: Reads a benchmark line; `null` when no known pair is found.
- `function parseDeviceLine(text: string): DeviceProfile | null`: Reads a device line; `null` when no known pair is found.
- `function parseHealthLine(text: string): HealthSummary | null`: Reads a health minute line; `null` when no known pair is found (and for the load and continuation lines).
- `function parseHealthMoreLine(text: string): HealthMore | null`: Reads the continuation of a minute window (a `health` line marked `phase=more`); `null` for any other line or when it has no `t0`.
- `function parseLoadLine(text: string): LoadSummary | null`: Reads an initial-load line (a `health` line marked `phase=load`); `null` for any other line.
- `function pathWithoutQuery(path: string): string`: The path with the query string and hash removed.
- `type PendingEvent`: Event waiting in the buffer: it gets its order number when it is sent.
- `function percentile(values: readonly unknown[], p: number): number | undefined`: Nearest-rank percentile: the value at rank `ceil(p / 100 * n)` of the sorted values (`p` 0 gives the minimum, 100 the maximum).
- `const RAW_ONLY_DEVICE_KEYS: readonly string[]`: Raw inputs that never leave as they are: the renderer text and the byte counts become family and bands.
- `function recordablePath(`: A path as it may be recorded: opaque segments masked and personal data redacted, percent-encoded or not.
- `function recordAudit(kind: AuditKind, text: string, at?: number): void`: Reports a fact to the installed sink; does nothing when there is none.
- `type RecordingMode`: How much the module collects: `full` for a few minutes on demand, `base` otherwise.
- `function recordingModeAt(`: Mode in force at `nowSeconds`: `full` until `fullUntilSeconds`, `base` after (or without a deadline).
- `type RedactOptions`: Options of `createTextRedactor`.
- `function reduceGpuRenderer(renderer: string):`: Reduces a graphics renderer text to a brand family and a class; the exact model is never kept.
- `type RemovalMode`: How lines left the document: `removed` from the view, `deleted` for good.
- `const REPEATABLE_KINDS: ReadonlySet<AuditKind>`: Only these kinds become "×N" when repeated in a row.
- `type RequestDescribeOptions`: Options of `describeRequest`.
- `type RequestLocale`: Sentences used to summarize an HTTP call (shared by browser and server adapters).
- `function resolveTextSanitizer(option: SanitizeTextOption): TextSanitizer | undefined`: Resolves a `SanitizeTextOption` to a function, or `undefined` when redaction is off; the default redactor is built once and shared.
- `function resolveTimers(partial: Partial<AuditTimers>`: Returns complete timers: the given functions win and the system ones fill the gaps.
- `type ResourceNameOptions`: Options of `sanitizeResourceName`.
- `function round1(value: number): number`: Rounds to one decimal place.
- `function round2(value: number): number`: Rounds to two decimal places.
- `const ROW_BANDS: ReadonlyArray<`: Bands of rows, lower bound included and upper excluded.
- `type RowBandCost`: Cost of one band.
- `type RowSample`: One observation: rows on the grid and time blocked in the same window.
- `function rowSamplesOf(summaries: readonly HealthSummary[]): RowSample[]`: Reads `gridRows` and `lt_ms` of each summary as samples (summaries without both are skipped).
- `function safeLabel(value: unknown, max: number`: Cleans a label chosen by the host (an `audit.span` name, a `data-testid`) with `cleanToken` and keeps it only if it is a short word-like token: it starts with a letter, holds only `A-Z a-z 0-9 _ -` and has no run of 5 di
- `type SanitizedDeviceSignals`: Result of `sanitizeDeviceSignals`.
- `function sanitizeDeviceSignals(raw: unknown): SanitizedDeviceSignals`: Keeps only what the schema allows and reduces what could identify: memory in bands, storage in bands, screen and viewport to multiples of 10, zoom to multiples of 5, GPU to a family (the renderer text and byte counts are
- `function sanitizeResourceName(value: unknown, options: ResourceNameOptions`: Turns a script or resource URL into a safe name: no scheme, user, host, query or hash.
- `function sanitizeScriptName(value: unknown, maxChars`: Turns a script URL or path into a name that tells which file weighs: only the last segment (no scheme, host, directory, query or hash), the extension kept, build hashes written as `[hash]` and UUIDs or long digit runs as
- `type SanitizeTextOption`: The effective `sanitizeText` of a session: a function, `false` to turn redaction off, or nothing for the default redactor (e-mail, CPF, CNPJ, Brazilian phone numbers and secrets).
- `const SCRIPT_HASH_PLACEHOLDER`: Written in place of a build hash (`index-[hash].js`): the same script groups across releases.
- `const SCRIPT_ID_PLACEHOLDER`: Written in place of a UUID or a long run of digits.
- `function seedToUnit(seed: string): number`: Maps a seed to a stable number in `[0, 1)`; the same seed always gives the same number.
- `function shouldRunBench(state:`: Whether the benchmark may run now: at most once an hour, and only while the page is idle.
- `const SNAPSHOT_KEYS: ReadonlyArray<keyof HealthSummary>`: Fields a collector may set as a snapshot (last value wins); the rest are computed from samples.
- `function stalledMsPerMinute(summary: HealthSummary): number | undefined`: Blocked ms per minute of a window (`lt_ms` scaled to 60 s); `undefined` without both fields.
- `function takeEvents(`: Cuts the next batch from the buffer, assigning order numbers, and prepends a warning when events were dropped.
- `type TextSanitizer`: Privacy hook: receives a text and returns the text that may be recorded; if it throws, nothing is recorded.
- `function topCulprits(summaries: readonly HealthSummary[], n`: The `n` scripts (default 3) that weigh most across summaries, heaviest first (ties by name).
- `function trimBuffer(state: AuditBufferState): void`: Drops events above `AUDIT_LIMITS.bufferEvents`, oldest non-error first, and counts them in `state.dropped`.
- `const UNAVAILABLE_GROUP_NAMES: readonly string[]`: Names, besides the keys of the profile, that `na` may carry: groups whose browser API was not there or was refused.
- `function userBaseline(`: Median and MAD of each metric over the summaries of one user; metrics with fewer than `minSamples` values are left out.
- `type UserBaseline`: The usual values of one user.
- `type Verdict`: Verdict of one metric or of a comparison.
- `type VersionCompareThresholds`: Limits for a metric to count as changed: both the absolute and the relative change must be reached.
- `type VersionComparison`: Change from one version to the next.
- `type VersionReport`: Result of `compareVersions`.
- `type VersionStats`: Numbers of one app version.
- `function withLazyBody<T extends object>(`: Adds a lazy `body` to a request summary: `read` runs on first use and the result is cached.

### `@tropicalhub/kit-audit/browser`

- `const AUDIT_VERSION`: Version of the package in this bundle; compare it with the installed one when a stale development cache is suspected.
- `type AuditTapsOptions`: Options of `installAuditTaps`.
- `const BENCH_ITERATIONS`: Iterations of the synthetic task; tuned so a current laptop takes about 50 ms (calibrated on a recent desktop Chrome: 17M iterations take about 50 ms).
- `const BENCH_RUNS`: Timed runs per benchmark.
- `type BrowserAudit`: Handle of a running browser audit session.
- `type BrowserAuditOptions`: Options of `startBrowserAudit`; also accepts injectable timers (`now`, `setTimer`, `clearTimer`) for tests.
- `type BrowserLocale`: Sentences the browser adapter writes, one member per kind of line.
- `const browserPtBR: BrowserLocale`: Default browser locale: Brazilian Portuguese.
- `type CallTiming`: A finished `fetch` or XHR call, as the capture reports it to the collector (times on the audit clock).
- `const CLICKABLE_SELECTOR`: CSS selector of what a person understands as "a button": where a click is recorded.
- `type ClickOptions`: Options of `describeClick`.
- `type CollectLocale`: Opening sentence of the initial-load line the collector writes (it carries no `=`; the pairs follow).
- `const collectPtBR: CollectLocale`: Default sentences, pt-BR.
- `type CorrelationOptions`: Options of the opt-in correlation headers that link a browser call to its server line.
- `function createHttpTransport(options: HttpTransportOptions): AuditTransport`: Creates the browser transport that POSTs each batch as JSON (and uses `sendBeacon` when the tab closes).
- `function createSpan(options: SpanOptions)`: Creates the `span(label, fn)` function that records start, end and duration of `fn`.
- `const DEFAULT_LONG_TASK_MS`: Default minimum duration (ms) of a main-thread task to be recorded.
- `const DEFAULT_REQUEST_HEADER`: Default name of the header that carries the request id.
- `const DEFAULT_SESSION_HEADER`: Default name of the header that carries the audit session id.
- `function describeClick(target: unknown, options: ClickOptions): string | null`: Returns the text of a click (the control's accessible name, never field content), or `null` when there is nothing to say.
- `function describeSessionOpen(info: SessionOpenInfo, locale: BrowserLocale): string`: Builds the text of the "opened the screen" line from `info`, in the given locale.
- `const DEVICE_GROUPS`: Names of the switchable groups of signals; see the table in the `device-health` guide.
- `type DeviceAudit`: What the page can ask of a running collector.
- `type DeviceEnv`: Everything the collector reads from the host.
- `type DeviceGroup`: One group of signals.
- `type DeviceOptions`: Options of the `device` module of `startBrowserAudit`.
- `type DeviceProbeOptions`: Fixed light probe to the host's own API.
- `type FetchCaptureOptions`: Options of `installFetchCapture`.
- `function generateSessionId(prefix`: Generates a random session id: `sess-` (or `prefix-`) plus 14 characters, which fits what a destination validating ids accepts.
- `type HttpTransportOptions`: Options of `createHttpTransport`.
- `function installAuditTaps(options: AuditTapsOptions): ()`: Installs the browser listeners (clicks, JS errors, rejections, connection, visibility, page close); returns the function that removes them all.
- `function installFetchCapture(options: FetchCaptureOptions): ()`: Wraps the global `fetch` to report each call to `onRequest` without changing what the caller sees; returns the function that restores the original.
- `function installLongTaskObserver(options: LongTaskOptions): ()`: Starts recording main-thread tasks above the threshold as `warn` lines (at most 50 per session); returns the function that stops it.
- `function installNavigationTap(options: NavigationOptions): ()`: Records single-page navigations (path only) by wrapping `pushState` and `replaceState` and listening to `popstate`; returns the function that undoes it.
- `function installXhrCapture(options: XhrCaptureOptions): ()`: Patches `XMLHttpRequest.prototype.open` and `send` to report each call to `onRequest`; returns the function that restores them.
- `type LongTaskOptions`: Options of `installLongTaskObserver`.
- `type MaybeAsync<T>`: A value, or a function (sync or async) evaluated at every send.
- `type NavigationOptions`: Options of `installNavigationTap`.
- `const ORIGINAL_FETCH`: Property of the wrapper that holds the untouched `fetch`, so the audit can send without being captured.
- `function parseJsonBody(body: unknown): unknown`: JSON body as an object, so that only its keys are looked at.
- `function parseUserAgent(userAgent: string | undefined): BrowserFacts`: Browser family, major version and platform family from the user agent text; the text itself is never kept.
- `function pathOf(url: string, baseUrl?: string): string`: The path (no query, no hash) of a possibly relative URL.
- `function screenSize(): string`: Returns the current window size as `1366x650` (`0x0` outside a browser).
- `type SessionOpenInfo`: Facts written on the "opened the screen" line.
- `function shortUserAgent(userAgent: string, unknown`: Shortens a user agent to a label such as `Chrome 141 · Linux`, without the whole text and without machine data.
- `type SpanOptions`: Options of `createSpan`.
- `function startBrowserAudit(options: BrowserAuditOptions): BrowserAudit`: Starts the audit of one browser session and returns a handle whose `stop()` tears everything down.
- `type TapTarget`: The slice of an event target the taps use; a real `window` or a test fake satisfies it.
- `function uncapturedFetch(`: Returns the `fetch` that is not captured: the original behind the wrapper, or `fetch` itself when there is none.
- `type XhrCaptureOptions`: Options of `installXhrCapture`.

### `@tropicalhub/kit-audit/browser/testing`

- `function createTestAudit(options: TestAuditOptions`: Starts one browser audit session whose output stays in memory.
- `function createTestAuditReader(parts:`: Reads sessions, lines and events out of a collecting transport.
- `type TestAudit`: A running test audit: the reader plus the audit itself.
- `type TestAuditOptions`: Options of `createTestAudit`; everything has a default.
- `type TestAuditReader`: Read side of a test audit: what reached the in-memory transport.
- `type TestAuditRecord`: A delivered event together with the session that produced it.

### `@tropicalhub/kit-audit/cli`

- `type CliDeps`
- `type CliOutput`
- `async function runCli(argv: readonly string[], deps: CliDeps): Promise<number>`: Runs the command and calls `deps.exit` once with the exit code (also returned).

### `@tropicalhub/kit-audit/file`

- `type AuditFileSystem`: The slice of `node:fs/promises` this transport uses.
- `function createNdjsonFileTransport(options: NdjsonFileTransportOptions): AuditTransport`: Creates a transport that appends each batch as one JSON line to a file, rotating by size.
- `function createStdoutTransport(options: StdoutTransportOptions`: Creates a transport that writes each batch as one JSON line to a stream (`process.stdout` by default).
- `const DEFAULT_MAX_FILE_BYTES`: Default size, in bytes, at which the file rotates: 5 MiB.
- `const DEFAULT_MAX_ROTATED_FILES`: Default number of rotated files kept besides the active one.
- `type LineWriter`: The slice of a writable stream the stdout transport uses.
- `type NdjsonFileTransportOptions`: Options of `createNdjsonFileTransport`.
- `const nodeAuditFileSystem: AuditFileSystem`: `AuditFileSystem` backed by `node:fs/promises`; the default of the file transport.
- `type StdoutTransportOptions`: Options of `createStdoutTransport`.

### `@tropicalhub/kit-audit/hubspot`

- `function appendAuditBatch(`: Appends an already validated batch (see `normalizeAuditBatch`) to the current record value.
- `type AppendOptions`: Options of `appendAuditBatch`.
- `type AppendResult`: Result of `appendAuditBatch`.
- `const AUDIT_GZIP_LEVEL`: Plain gzip: level 9 costs more CPU and gains little on this kind of text.
- `const AUDIT_HUBSPOT_TIMEOUT_MS`: Deadline of each HubSpot call of the appender, in ms: slow must not hold the queue of the object.
- `const AUDIT_JSON_VERSION`: Version of the JSON shape; changes only when a field is removed or changes meaning.
- `const AUDIT_MAX_DECODED_BYTES`: Ceiling of the decoded bytes accepted on read (a forged value cannot blow up).
- `const AUDIT_MAX_TEXT_CHARACTERS`: Ceiling of the uncompressed text accepted on write.
- `const AUDIT_NAME_TIMEOUT_MS`: The user name is a comfort: it must not hold the object's slots.
- `type AuditAppendResult`: Outcome of one `append` call.
- `type AuditError`: Error of the audit transport: a stable `code` and, when there is one, an HTTP `status`.
- `type AuditFormatProfile`: Fully resolved, frozen format of the audit record: title, labels, clock zone and size limits.
- `type AuditFormatProfileOverrides`: Values that replace the profile defaults; every field is optional.
- `type AuditHandler`: Handler of the audit route: takes the object id and the body, resolves with a response.
- `type AuditHandlerResponse`: What the handler answers: an HTTP `status` and the `json` body to send.
- `type AuditHeaderWords`: The three words printed in a session header; each is one token (no whitespace).
- `type AuditJsonLine`: One line of a session in the JSON cut.
- `type AuditJsonOmitted`: Marker for sessions cut for size.
- `type AuditJsonOptions`: Options of `buildAuditJson`.
- `type AuditJsonSession`: A session in the JSON cut.
- `type AuditLine`: One event line of the record, taken apart.
- `type AuditLog`: The record as a model: free text before the sessions, then sessions and omission markers.
- `type AuditLogJson`: The record as stable JSON data.
- `type AuditNearLimitInfo`: Sizes reported to `onNearLimit`; never holds event text.
- `type AuditObjectHooks`: Observation hooks of the appender; they receive sizes only, never event text.
- `type AuditOmitted`: Marker of sessions cut for size.
- `type AuditOrigin`: Where a line came from: the screen or the server.
- `type AuditPruneInfo`: Sizes reported to `onPrune`; never holds event text.
- `type AuditRouteFailure`: A route that failed, with how often and with which statuses.
- `type AuditSearchHit`: An object whose record matched the search; holds counts only, never event text.
- `type AuditSearchOptions`: Options of `searchAuditObjects`.
- `type AuditSearchRecord`: A kept object with its decoded record, handed to `onRecord`.
- `type AuditSearchResult`: Outcome of `searchAuditObjects`.
- `type AuditSession`: One session of the record: its header fields and its printed lines.
- `type AuditSessionSummary`: Numbers of one logical session (a client session and its `-srv` pair count once).
- `type AuditSlowRequest`: A request at or above the slow threshold, as read from the record.
- `type AuditSummary`: The record boiled down to totals, slow requests, failing routes and per-session numbers.
- `type AuditSummaryOptions`: Options of `summarizeAuditLog`.
- `function buildAuditJson(`: Turns a parsed record into stable JSON data for scripts and agents; never holds a token.
- `function cleanAuditText(`: Cleans text for the record: one line, no control characters, capped with an ellipsis.
- `const CLIENT_ORIGIN_MARK`: Origin mark of a line from the client session, written by `mergeSiblingSessions` (same width as the server mark).
- `function createAuditError(`: Builds an `AuditError` with a stable `code` and an optional HTTP `status`.
- `function createAuditHandler(appender:`: Creates the framework-free handler of the audit route on top of an appender.
- `function createFormatProfile(`: Validates and freezes a format profile; the defaults fill what is not given.
- `function createHubspotAuditAppender(config: HubspotAuditAppenderConfig):`: Creates an appender that writes audit batches into one property of a HubSpot object (read, merge, write), one batch at a time per object.
- `function createHubspotClient(config: HubspotClientConfig):`: Creates a minimal HubSpot client on top of `fetch`: per-call deadline, status errors and wait-and-retry on 429.
- `function dateOfMark(line: string): string | null`: Returns the `dd/MM/yyyy` of a date mark line (`--- dd/MM/yyyy`), or `null` when the line is not one.
- `function decodeAuditValue(raw: unknown, profile: AuditFormatProfile): string | null`: Decodes a stored property value back to record text (plain values pass through).
- `const DEFAULT_FORMAT_PROFILE: AuditFormatProfile`: The neutral profile used when none is passed: the defaults of `createFormatProfile`.
- `const DEFAULT_MAX_429_RETRIES`: Repeats allowed after a 429 before the 429 itself is raised.
- `const DEFAULT_SLOW_MS`: Default threshold, in ms, from which a request counts as slow.
- `function defaultEnvironmentLabel(nodeEnv: string | undefined): string`: Environment label of the session header: `produção` in production, `homologação` otherwise.
- `function emptyAuditLog(): AuditLog`: Returns a record with no preamble and no sessions.
- `function encodeAuditValue(`: Encodes record text as a property value: plain while it fits `budget`, gzip + base64 when not.
- `type EncodedAuditValue`: Result of `encodeAuditValue`.
- `const FOLDED_COUNT`: Trailing repeat counter the collector already folded in (`(×3)`; it only ever writes `×`).
- `function formatAuditClock(ms: number, profile: AuditFormatProfile): string`: Formats a timestamp (ms) as `HH:MM:SS` in the time zone of the profile.
- `function formatAuditDate(ms: number, profile: AuditFormatProfile): string`: Formats a timestamp (ms) as `dd/MM/yyyy` in the time zone of the profile.
- `function formatAuditDateTime(ms: number, profile: AuditFormatProfile): string`: Formats a timestamp (ms) as `dd/MM/yyyy HH:MM:SS` in the time zone of the profile.
- `function getHubspot429DelayMs(`: How long to wait before repeating after a 429.
- `function groupAuditLog(log: AuditLog, profile: AuditFormatProfile): AuditLog`: Applies `groupSessionLines` to every session of a record.
- `type GroupedEntry`: A line of a session (continuations included) or a group of identical ones.
- `function groupSessionLines(`: Groups the repeated error lines of one session: same origin, same label and same text (the collector's own `(×N)` suffix ignored).
- `type HubspotAuditAppenderConfig`: Configuration of `createHubspotAuditAppender`.
- `type HubspotClientConfig`: Configuration of `createHubspotClient`.
- `type HubspotError`: Error raised by the HubSpot client.
- `type HubspotRequest`: Sends one HubSpot API call and resolves with the parsed JSON body (or text, or `undefined` when empty).
- `type HubspotRequestOptions`: Per-call options of a `HubspotRequest`; each overrides the client default.
- `const MAX_PENDING_PER_OBJECT`: Batches waiting their turn per object; above it the sender is told to wait.
- `function mergeSiblingSessions(log: AuditLog): AuditLog`: Merges each client session with its `-srv` sibling into one session.
- `function normalizeAuditBatch(`: Validates and cleans a batch body from the screen or the server.
- `type NormalizedAuditBatch`: A validated, cleaned batch ready to append; event text is already one line and capped.
- `function parseAuditLine(line: string, profile: AuditFormatProfile): AuditLine | null`: Parses one timed event line of the record; `null` when the text is not an event line.
- `function parseAuditLog(text: unknown, profile: AuditFormatProfile): AuditLog`: Parses the stored text into a record model.
- `function parseRetryAfterMs(value: unknown, now: number`: `Retry-After` as seconds or as a date, in milliseconds; `null` when absent or invalid.
- `function pruneAuditLog(`: Prunes a record model until it fits `budget` (default `profile.storedBudget`).
- `type PruneOptions`: Options of `pruneAuditLog`.
- `function readAuditLog(`: Decodes a stored value and renders the cut by the filter (only the sessions with an error, the N most recent ones or one session) as text ready to read.
- `type ReadFilter`: Filter of the read cut; unset members keep everything.
- `function readSessionTelemetry(`: Reads the device telemetry of a record, per session.
- `function renderAuditLog(log: AuditLog, profile: AuditFormatProfile): string`: Renders a record model as the text stored in the property.
- `function renderGroupedEntry(entry: GroupedEntry): string[]`: Prints a group as its first line plus ` ×N (até HH:MM:SS)`, or unchanged when it is a single event.
- `const SEARCH_MAX_IDS`: The `IN` filter of HubSpot takes up to this many values.
- `const SEARCH_MAX_PAGES`: Pages scanned at most, whatever the limit: the search API is rate limited.
- `const SEARCH_PAGE_SIZE`: Objects asked per HubSpot search page.
- `async function searchAuditObjects(`: Finds HubSpot objects whose audit record matches the options, with the search API.
- `function selectAuditLog(`: Decodes a stored value and returns the record model cut by the filter.
- `const SERVER_ORIGIN_MARK`: Origin mark of a line from the server session, written by `mergeSiblingSessions`.
- `const SERVER_SESSION_SUFFIX`: Suffix of the id of the sibling session where the server writes its own lines.
- `type SessionTelemetry`: Telemetry of one session of the record.
- `function shrinkAuditLines(`: Shrinks the lines of one session.
- `type ShrinkShape`: How much of a session `shrinkAuditLines` keeps.
- `function summarizeAuditLog(`: Summarizes a parsed record: totals, slow requests, failing routes and per-session numbers.

### `@tropicalhub/kit-audit/locale/pt-br`

- `const deviceHealthPtBR: DeviceHealthLocale`: Brazilian Portuguese sentences of the device telemetry lines.
- `const ptBR: AuditLocale`: Brazilian Portuguese sentences for the recorder, the mutation auditor and the field diff.
- `const requestPtBR: RequestLocale`: Brazilian Portuguese sentences for HTTP call summaries (`describeRequest`).

### `@tropicalhub/kit-audit/next`

- `type AuditRouteHandlerOptions`: Options of `createAuditRouteHandler`.
- `type AuditRouteRequest`: What the handler needs from a `Request` (its body as text, and its headers when it has them); the real one satisfies it.
- `function createAuditRouteHandler(`: Creates the route handler that receives the client's batch and writes it through the transport.
- `const DEFAULT_MAX_BODY_CHARACTERS`: Default maximum body size accepted by the route handler, in characters.
- `function withServerAudit<Context`: Wraps a route handler.

### `@tropicalhub/kit-audit/next/instrumentation`

- `type AuditInstrumentation`: Result of `createAuditInstrumentation`.
- `type AuditInstrumentationOptions`: Options of `createAuditInstrumentation`: every `ServerAuditOptions` member plus the ones below.
- `function createAuditInstrumentation(`: Creates the server audit once and returns the `register` function for Next's `instrumentation.ts`.

### `@tropicalhub/kit-audit/node`

- `type AuditHttpRequest`: The slice of an HTTP request this module reads (Express, Fastify raw, Node `http`).
- `type AuditHttpResponse`: The slice of an HTTP response this module reads and writes.
- `type AuditRequestContext`: Identity of the request being handled, stored for the whole async call chain.
- `function createServerAudit(options: ServerAuditOptions)`: Creates the server audit: a middleware, a request-scoped `record` and an outgoing `fetch` capture.
- `function currentAuditContext(): AuditRequestContext | undefined`: Returns the context of the request being handled, or `undefined` outside one.
- `const DEFAULT_MAX_NEW_SESSIONS_PER_MINUTE`: Default limit of new sessions accepted per minute.
- `const DEFAULT_REQUEST_HEADER`: Default (lowercase) name of the header that carries the request id.
- `const DEFAULT_SESSION_HEADER`: Default (lowercase) name of the header that carries the client's audit session id.
- `function runWithAuditContext<T>(context: AuditRequestContext, run: ()`: Runs `run` with `context` as the current request context and returns its result.
- `const SERVER_SESSION_SUFFIX`: Suffix appended to the client session id to name the server's sibling session.
- `type ServerAudit`: Handle returned by `createServerAudit`: `middleware`, `record`, `captureOutgoingFetch`, `close` and the live `sessions` count.
- `type ServerAuditOptions`: Options of `createServerAudit`; also accepts injectable timers (`now`, `setTimer`, `clearTimer`) for tests.

### `@tropicalhub/kit-audit/otel`

- `function createOtelAuditTransport(options: OtelAuditTransportOptions): AuditTransport`: Creates a transport that emits each audit event as one OTel log record.
- `const OTEL_METRIC_ATTRIBUTES`: Attribute keys; every value comes from a closed set (see module note).
- `const OTEL_METRIC_NAMES`: Stable instrument names; changing one is a breaking change.
- `type OtelAuditTransportOptions`: Options of `createOtelAuditTransport`.
- `type OtelCounter`: The slice of an OTel `Counter` this module uses.
- `type OtelHistogram`: The slice of an OTel `Histogram` this module uses.
- `type OtelLogger`: The slice of an OTel `Logger` this transport uses.
- `type OtelMeter`: The slice of an OTel `Meter` this module uses (`metrics.getMeter(...)`).
- `type OtelMetricAttributes`: Attribute map used by the metrics: string values only, from closed sets.
- `function toOtelLogRecord(batch: AuditBatch, event: AuditEvent): LogRecord`: Maps one audit event to an OTel log record: severity from the event kind, the event text as body, and session, order, kind, user id, version, source and request id as attributes.

### `@tropicalhub/kit-audit/react`

- `const AUDIT_VERSION`: Version of the package in this bundle; compare it with the installed one when a stale development cache is suspected.
- `function AuditProvider(props: AuditProviderProps): ReactNode`: React provider that starts one browser audit session while mounted and stops it on unmount.
- `type AuditProviderProps`: Props of `AuditProvider`.
- `function useAudit(): UseAudit`: Returns the active session id and a `record` function; both are inert outside a provider.
- `type UseAudit`: What `useAudit` returns.

### `@tropicalhub/kit-audit/solid`

- `const AUDIT_VERSION`: Version of the package in this bundle; compare it with the installed one when a stale development cache is suspected.
- `function auditComponentError(`: Records an `error` line with the failure of `component` and the (redacted, clipped) message; never throws.
- `function auditedFallback<T>(`: Returns a fallback for Solid's `ErrorBoundary` that records the error, then runs `fallback` and returns what it returns.
- `type AuditedFallbackOptions`: Options of `auditComponentError` and `auditedFallback`.
- `function AuditProvider(props: AuditProviderProps): JSX.Element`: Starts the audit (see `createAudit`) and exposes it to the children through `useAudit`.
- `type AuditProviderProps`: Props of `AuditProvider`: the `createAudit` options plus the children.
- `function createAudit(options: CreateAuditOptions): Accessor<BrowserAudit | undefined>`: Starts a browser audit session for each open object and records field changes; torn down on cleanup.
- `type CreateAuditOptions`: Options of `createAudit`: the browser audit options (minus the ones Solid supplies) plus reactive accessors.
- `function useAudit(): Accessor<BrowserAudit | undefined>`: Accessor of the running audit; `undefined` while no session is open (no object, or on the server).

### `@tropicalhub/kit-audit/solid/testing`

- `function createTestAudit(options: SolidTestAuditOptions`: Creates the in-memory audit and a provider to wrap the component under test.
- `type SolidTestAudit`: A test audit for Solid: render `AuditProvider` around the component under test.
- `type SolidTestAuditOptions`: Options of the Solid `createTestAudit`: the browser ones plus the open object.
- `type TestAuditOptions`: Options of `createTestAudit`; everything has a default.
- `type TestAuditReader`: Read side of a test audit: what reached the in-memory transport.
- `type TestAuditRecord`: A delivered event together with the session that produced it.

### `@tropicalhub/kit-audit/testing`

- `type CollectingTransport`: A transport that stores what it receives instead of sending it.
- `function createCollectingTransport(): CollectingTransport`: Creates a transport that collects every batch in `batches` and answers ok unless told otherwise with `respondWith`.
- `function createFakeClock(start`: Creates a fake clock whose time only moves with `advance`.
- `type FakeClock`: A deterministic clock: usable wherever `Partial<AuditTimers>` is accepted.

<!-- exports:end -->
