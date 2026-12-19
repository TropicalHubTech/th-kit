# Device health

Answers a question the audit of actions cannot: is the slowness coming from the person's computer, the network or the server? The collector lives in `/browser`, the line format and the analyses in the root of `@tropicalhub/kit-audit`, storage and reading in `/hubspot`, and the reports in the `th-audit` command.

## Rules that never change

1. Opt-in and additive. Without the `device` option nothing new is recorded.
2. Update the destination BEFORE the screen. It must know the kinds `device`, `bench` and `health`. The HubSpot destination stores an unknown kind with the label of `info`, but a validator of your own that rejects unknown kinds refuses the whole batch.
3. Never personal data: no IP, geolocation, machine name, extension list, page text, query or body.
4. The audit never throws: every function returns a value, `undefined` or `null`.
5. A missing field means "unavailable", never zero. Counters equal to zero are omitted, except `lt_n` and `lt_ms` when `longTasks` was observed.

## Turning it on

```ts
import { createHttpTransport, startBrowserAudit } from "@tropicalhub/kit-audit/browser";

declare const grid: { visibleRows: () => number };
declare const consentBanner: { accepted: () => boolean };
declare function report(alert: unknown): void;

const audit = startBrowserAudit({
  userId: () => "u1",
  version: "1.0.0",
  transport: createHttpTransport({ url: "/api/audit" }),
  device: {
    allGroups: true, // every group except the explicit opt-ins; only with a privacy notice
    groups: { energy: false }, // allGroups minus one
    probe: { url: "/api/ping", intervalSecs: 30 },
    gridRows: () => grid.visibleRows(),
    onAlert: (alert) => report(alert),
    consent: () => consentBanner.accepted(),
  },
});

audit.device.recordFull(10); // denser sampling for 10 minutes, groups already on only
audit.device.setConsent(false); // "withdraw consent" button
```

Every group starts off: only groups set to `true` collect, and with none on no browser API is touched. `allGroups: true` turns on all groups at once (a group set to `false` stays off) EXCEPT the explicit opt-ins `gpu`, `cpuPressure` and `reports`, which switch on only by name. `probe` also needs the `probe` option. `health` is the master of continuous collection: without it only `profile` and `benchmark` write. `gpu` needs `profile`; `cpuPressure` and `reports` need `health`. A signal the browser does not offer disappears from the line (in the profile it lands in `na`) and nothing breaks. Chromium only: memory, long tasks and long animation frames (Chrome 123 or later), INP in part, LCP and CLS, battery, connection type and RTT, freeze, reports (crash reports never arrive). `cpuPressure` needs desktop Chrome or Edge 125 or later, a secure context and, in a cross-origin iframe, `allow="compute-pressure"`. `benchmark` needs Worker and Blob; server times of `correlation` only on origins that send `Timing-Allow-Origin`.

| Group            | Collects                                                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `profile`        | The `device` line: cores, memory band, browser, OS, screen, storage bands, preferences, monitors (only if the permission was already granted). |
| `gpu`            | GPU family and class, never the model, from a disposable WebGL context; skipped when the page has more than 4 canvases.                        |
| `benchmark`      | Three timed runs (about 50 ms each) in a Worker: the `bench` line.                                                                             |
| `health`         | One `health` line per window with the verdict.                                                                                                 |
| `memory`         | Heap peak, average, limit, trend, headroom; total memory only on cross-origin isolated pages.                                                  |
| `longTasks`      | Long tasks, long animation frames, heaviest scripts (file name only).                                                                          |
| `responsiveness` | INP p50, p75, p95, the slowest event and its target (`data-testid`, role or tag, never text), named actions from `audit.span`.                 |
| `fluidity`       | Frames per second, frames over 50 ms, frozen frames over 200 ms, in bursts of 2 s every 10 s, paused when the tab is hidden.                   |
| `vitals`         | LCP (element, slowest phase), CLS, FCP, TTFB, without a library.                                                                               |
| `navigation`     | The initial load line, from Navigation and Resource Timing.                                                                                    |
| `network`        | Effective type, RTT, downlink, data saver, drops.                                                                                              |
| `energy`         | Battery level, charging, suspected power saver (systematic timer lateness).                                                                    |
| `tabState`       | Visible and hidden seconds, trips to the background, freezes, throttling.                                                                      |
| `dom`            | Nodes, depth (walked in slices of about 1.5 ms), `gridRows`.                                                                                   |
| `errors`         | Script errors, rejections and resource failures per window.                                                                                    |
| `correlation`    | Server time against device time of each call.                                                                                                  |
| `probe`          | A light request to your own API while the page is visible, online and idle.                                                                    |
| `cpuPressure`    | Compute Pressure state of the whole machine: the worst state and the share of time in `serious` or `critical`.                                 |
| `reports`        | Browser intervention and deprecation reports: only type and id.                                                                                |

### Options of `device`

| Option                    | Default             | What it does                                                                                                          |
| ------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `enabled`                 | `true`              | Master switch of the module.                                                                                          |
| `groups`, `allGroups`     | all off             | As above.                                                                                                             |
| `consent`                 | none                | `() => boolean \| Promise<boolean>`.                                                                                  |
| `summaryIntervalSecs`     | 60 (minimum 5)      | Seconds covered by each `health` line.                                                                                |
| `sampleIntervalSecs`      | memory 15, DOM 60   | Sampling of memory and DOM (5 and 20 under `recordFull`).                                                             |
| `gridRows`                | none                | Returns the rows the grid shows, or `undefined`.                                                                      |
| `probe`                   | none                | `url` (a path, or a function), `allowedOrigins`, `intervalSecs` (30), `method` (`GET` or `HEAD`), `timeoutMs` (4000). |
| `onAlert`, `alertRules`   | none                | Receives alerts when a window closes; overrides of `defaultAlertRules`.                                               |
| `recordFull`              | none                | Receives the controller `(minutes) => void` once, to wire to a remote switch.                                         |
| `appVersion`              | the audit `version` | Short version written as `appV`.                                                                                      |
| `thresholds`              | defaults            | Overrides of `defaultBottleneckThresholds`.                                                                           |
| `locale`, `collectLocale` | pt-BR               | Sentences of the lines (`deviceHealthPtBR`) and of the load line (`collectPtBR`).                                     |
| `selfBudgetMs`            | 400                 | Milliseconds the collector may spend in a window before optional sampling pauses.                                     |

The probe takes a path of your own origin, or an absolute URL whose origin is in `allowedOrigins` (`https`, or `http` on localhost). It goes without credentials, redirects are never followed, query and fragment are dropped, nothing about the host is recorded, and an origin outside the list is refused silently. The API must allow CORS and `Timing-Allow-Origin` (see `browser.md`).

### Consent

`consent()` is asked before starting, at every window and again right before each line is written (including at page close). A boolean takes effect at once; a promise counts as the last known answer until it settles, and a `false` closes the gate when it resolves. `false`, a throw or a rejection means nothing is collected or written and everything is uninstalled (observers, listeners, timers, worker, probe); only the clock that asks again stays. `setConsent(false)` is an immediate revocation that wins over `consent()` until `setConsent(true)`. The past is never read: only measures that started after collection was released count, and the initial load only if consent held from the start of the page.

### Loading and windows

The collector is a separate module loaded by a dynamic `import()` only when `device` is given. Collection starts when it arrives; `recordFull`, calls, errors and spans that happen before are queued (up to 500) and replayed in order, `setConsent(false)` is immediate even while loading, `stop()` before arrival collects nothing, and a failed load degrades silently without retrying.

The window closes on `pagehide` or `stop()`; a trip to another tab only adds hidden time (`hid_s`). Repeated page closes write at most one line per half window, and a `base` window with the tab hidden throughout is not written. `recordFull(minutes)` gives 20 s windows with every field (`rec=full`) for up to 120 minutes, for groups already on. The collector measures its own cost (`self_ms`) and pauses optional sampling once a window passes `selfBudgetMs`. With the recorder buffer at 75% the line is cut to 150 characters with `degraded=buffer`.

### Privacy notice

Whoever enables the module owes the people measured a notice. It must state: what is measured (device size in bands, a short processor speed test, per-minute performance indicators, how long each server call took, plus the CPU pressure state and the count of browser notices when those groups are on); that the active groups are recorded; that idleness is read only as the instant of the last click, key or scroll, and only when `benchmark` or `probe` is on; what is never collected (name, e-mail, IP, location, machine name, extensions, installed programs, page content, typed text, field values, URLs with parameters, request bodies, the text of clicked elements); that values are banded; the purpose (diagnosing and improving performance, never evaluating people, never sold); the retention period (90 days then deletion is the suggestion); and how consent works, or whom to ask to turn collection off.

## The lines

A line is a short sentence from `DeviceHealthLocale` followed by space-free `key=value` pairs:

```text
saúde do dispositivo t0=3540 secs=60 bn=device lt_ms=11800 inp75_ms=420 fps=14.5
```

The sentence never contains `=` and the reader ignores it. Values are whole or have one decimal (a point, in any language) and carry the unit in the key: `_ms`, `_mb`, `_pct`, `_mbps`, `_mbpm`, `_s`, `_n`, `_gb`. Text becomes a token (only `A-Z a-z 0-9 . _ ~ / + -`, anything else `_`). Lists are comma separated; named pairs are `name:ms` or `name:ms:n`, at most 3. Booleans are `1` or `0`; a flag is written only when true. Unknown keys and invalid values are ignored on reading. HubSpot record labels are `disp`, `bench` and `saude`.

`formatDeviceLine`, `formatBenchLine` and `formatHealthLine` write; `parseDeviceLine`, `parseBenchLine` and `parseHealthLine` read (`null` when no known pair is found). Lines pass through the default redactor unchanged.

### `device`: once per session, at most 300 characters

- Hardware: `cpu`, `ram_gb` (bands 0.25, 0.5, 1, 2, 4, 8), `ramCap`, `gpu`, `gpuCls` (`integrated`, `discrete`, `software`, `unknown`), `hwAccel`, `devClass` (`A` to `D`).
- Software: `br`, `brv` (major only), `os`, `mob`, `arch`, `bits`, `lang`, `tz`.
- Display: `scrW`, `scrH`, `vpW`, `vpH` (multiples of 10), `dpr`, `depth`, `zoom_pct` (multiples of 5), `mon`.
- State: `rm`, `scheme`, `saveData`, `psave`, `discarded`, `quota` (`1g 5g 20g 100g 500g max`), `usage` (`10m 100m 500m 1g 5g max`), and the flags `forcedColors`, `contrastMore`, `reducedTransparency`, `dprHigh`, `zoomNot100` (marks only, no detection of assistive technology).
- Policy: `rec` (`full` or `base`), `coleta` (the groups on, by short name: `perfil`, `bench`, `saude`, `mem`, `travas`, `resp`, `fluidez`, `vitais`, `carga`, `rede`, `energia`, `aba`, `dom`, `erros`, `corr`, `sonda`, `gpu`, `cpuPress`, `reports`), `consent` (`on` or `none`) and `na` (what the browser did not offer, plus `cpuPressure` or `reports` when their API is missing or refused).

`ram_gb=8` means 8 GB or more (`ramCap`): browsers cap the value and no web API reports installed RAM, so the library never claims it. `coleta=all` stands for every group `allGroups` turns on, a meaning fixed forever so an old record stays truthful; the explicit opt-ins (`EXPLICIT_COLLECTION_GROUPS`: `sonda`, `gpu`, `cpuPress`, `reports`) appear by name, as in `all,sonda`; `expandCollection` opens it back. With `profile` off but another group on, a minimal `device` line carries only `coleta` and `consent`. Past 300 characters `formatDeviceLine` drops keys from the least valuable (`na`, `ramCap`, `scheme`, `rm`, the flags, `depth`, `mon`, and so on up to `brv`); `consent`, `coleta` and `rec` are cut last.

### `bench`

`idx` (`reference / median(runs) * 100`; 100 is the reference machine, `BENCH_REFERENCE_MS` is 100 ms), `runs_ms`, `worker`, `drift_pct` and the flag `cpuCont`. It runs once per session, then at most once an hour (`shouldRunBench`), only with the tab visible, the page without input for 3 s and a battery not under 20% unless charging. A blocked Worker or Blob writes one line with `worker=0` and never retries. The `device` line waits up to 30 s for the first benchmark so it can carry `devClass`.

### `health`: one per window, at most 300 characters

- Window: `t0` (seconds since the session opened), `secs`, `rec`, `recUntil_s`, `appV`, `bn` (`device`, `network`, `server`, `indeterminate`), `bnConf_pct`.
- Memory: `heapPk_mb`, `heapAvg_mb`, `heapLim_mb`, `heapTrend_mbpm` (needs 3 samples over 20 s), `heapHeadroom_pct` (`100 - peak / limit * 100`), `uaMem_mb`, `uaMemPage_mb`, `uaMemOther_mb`, `memPress`.
- CPU and reports: `cpuPress`, `cpuPressSer_pct`, `reports_n`, `reports` (up to 3 `id:n`, prefixed `int_` or `dep_`).
- Stalls: `lt_n`, `lt_ms`, `ltP50_ms`, `ltP95_ms`, `ltMax_ms`, `loaf_n`, `loafMax_ms`, `loafTop` (up to 3 `name:ms`).
- Responsiveness and fluidity: `inp50_ms`, `inp75_ms`, `inp95_ms`, `worstEv`, `worstTgt`, `worstEv_ms`, `fps`, `slowFr_pct`, `frozen_n`.
- Vitals and network: `lcp_ms`, `cls_milli` (thousandths: 0.05 is 50), `fcp_ms`, `ttfb_ms`, `lcpEl`, `lcpPh`, `net`, `rtt_ms`, `down_mbps`, `save`, `online`, `netChg_n`, `api50_ms`, `api95_ms`, `api_n`, `probe_ms`, `probeN`.
- Device and tab: `batt_pct`, `chg`, `psaveSus`, `vis_s`, `hid_s`, `bg_n`, `thrSus`, `frz_n`, `dom_n`, `domDepth`, `gridRows`, `actions` (up to 3 `name:ms:n`, the p75 per `audit.span` name).
- Errors and correlation: `jsErr_n`, `rej_n`, `resErr_n`, `srv50_ms`, `srv95_ms`, `dev50_ms`, `dev95_ms`, `calls_n`, `self_ms`, `degraded` (`size` or `buffer`).

`serverMs` is the time the server took (`Server-Timing` metric `total`, `app`, `srv` or `server`; otherwise first byte minus request start, less the RTT estimate). `deviceMs` is the time the device spent working on the call after the download, until the second animation frame; the rest is network, and `calls_n` counts only calls with both. `probe_ms` is the p50 of the probe, the direct measure of whether the path to the server is fast. `loafTop` sums by file name only (`sanitizeScriptName` keeps the extension, turns a bundler hash into `[hash]` and a UUID or 5 or more digits into `[id]`); a script at the page's own address is `inline`.

### Continuation, load, size

Past 300 characters `formatHealthLines` first moves `actions` and `loafTop` to a second `health` line marked `phase=more` with the same `t0`, then drops fields. `parseHealthLine` returns `null` for it; `parseHealthMoreLine` reads it and `mergeHealthMore(summaries, more)` rejoins by `t0`. An old reader sees an extra window with only those fields, and the kind is still `health`. The initial load is one more `health` line marked `phase=load`, written once after `load`, with no `t0` or `secs`: `dns_ms`, `tcp_ms`, `tls_ms`, `ttfb_ms`, `dl_ms`, `parse_ms`, `dcl_ms`, `load_ms`, `xfer_kb`, `dec_kb`, `cache_hit`, `jsN`, `jsMs`, `cssN`, `cssMs`, `apiN`, `apiMs`, `slowTop` (up to 3 `path:ms`). `formatLoadLine` and `parseLoadLine` keep it within 300 characters; `phase`, `ttfb_ms` and `load_ms` never go.

`degradeHealthSummary` (called by `formatHealthLine`) drops fields from least to most valuable (`HEALTH_DROP_ORDER`) and writes `degraded=size`; the window, `appV`, `bn`, `lt_n`, `lt_ms`, `inp75_ms`, `fps`, `ttfb_ms`, `rtt_ms`, `probe_ms`, `gridRows`, `srv50_ms`, `dev50_ms`, the heap peak and trend and the error counts stay. `rec=base` (default) keeps only `BASE_HEALTH_KEYS`; `rec=full` keeps everything. `applyRecordingMode(summary, mode)` applies the cut and `recordingModeAt(until, now)` returns to `base` by itself.

## The verdict: `classifyBottleneck(window, overrides?)`

Each piece of evidence adds points to a hypothesis; the winner needs `minScore` 2 and a lead of `minMargin` 1. A tie, a window under `minSecs` (20 s), or fewer than `minSignals` (2) present signals (stalled share, INP, fps, `srv50_ms`, `dev50_ms`, TTFB, RTT, link, probe, `cpuPress`) give `indeterminate` with confidence 0. Confidence is `score / (score + runnerUp + 1)`. The result has `bottleneck`, `confidence`, `reasons` (the codes below) and `scores`. Limits are `defaultBottleneckThresholds`.

| Code                                  | Default condition                                                                           | Points                |
| ------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------- |
| `stalled_high`                        | `lt_ms / (secs * 1000) >= 10%`                                                              | device +2             |
| `inp_high`                            | `inp75_ms >= 200`                                                                           | device +1             |
| `fps_low`                             | `fps <= 30`                                                                                 | device +1             |
| `device_time_dominates`               | `dev50 >= 200` and `dev50 >= 1.5 * srv50`                                                   | device +2             |
| `server_slow`                         | `srv50_ms >= 800`                                                                           | server +2             |
| `server_time_dominates`               | `srv50 >= 200` and `srv50 >= 1.5 * dev50`                                                   | server +1             |
| `ttfb_high`, `ttfb_high_on_slow_link` | `ttfb_ms >= 800`, with a good or a slow link                                                | server +1, network +1 |
| `rtt_high`                            | `rtt_ms >= 300`                                                                             | network +2            |
| `slow_link`                           | `down_mbps <= 1.5`, or `net` in `slow-2g`, `2g`, `3g`                                       | network +1            |
| `probe_fast_screen_slow`              | `probe_ms <= 300` and the screen is slow                                                    | device +3             |
| `probe_slow`, `probe_slow_network`    | `probe_ms >= 800`; network if RTT or link is bad, else server                               | +3                    |
| `cpu_pressure_sustained`              | `cpuPress` serious or critical, `cpuPressSer_pct >= 50`, `srv50_ms < 800`, `probe_ms < 800` | device +3             |
| `heap_pressure`                       | `heapHeadroom_pct <= 15` and `heapTrend_mbpm >= 1`                                          | device +2             |

The probe and sustained CPU pressure are direct evidence and outweigh any single threshold.

## Device class: `classifyDevice`

Each present signal becomes a tier (A 0 to D 3); the weighted mean is rounded (`< 0.5` A, `< 1.5` B, `< 2.5` C, else D). Missing signals and GPU `unknown` are left out, never guessed. `confidence` is the share of the total weight present. With no signal the class is `null`.

| Signal       | A        | B          | C     | D        | Weight |
| ------------ | -------- | ---------- | ----- | -------- | ------ |
| `cores`      | >= 8     | >= 4       | >= 2  | less     | 1      |
| `memGb`      | >= 8     | >= 4       | >= 2  | less     | 1      |
| `benchIndex` | >= 150   | >= 80      | >= 40 | less     | 3      |
| `gpuClass`   | discrete | integrated |       | software | 1      |

Memory at the browser ceiling (`memGbCapped`) keeps tier A but counts half in the confidence (`CAPPED_MEMORY_CONFIDENCE_FACTOR`). Limits are `defaultDeviceClassThresholds`; `computeBenchIndex(runsMs)` gives `idx`.

## Analyses (pure: they only read summaries)

- `detectBenchDrift(history)`: last run against the median of the earlier ones (`benchDrift_pct`); `cpuContention` when the last run was on a quiet tab and fell 25% or more. With `cpuPressure` on and a known state, `cpuCont` instead means a quiet tab and the CPU in `serious` or `critical` when the run began.
- `costPerRows(samples)` (with `rowSamplesOf`): blocked ms per 100 rows in the bands `0-50`, `50-100`, `100-150`, `150-250`, `250+`.
- `topCulprits(summaries, n = 3)`: heaviest scripts across `loafTop`.
- `compareVersions(summaries)`: per `appV`, INP p75 (p50 and p75), blocked ms per minute, fps and the share of windows blamed on the device, each version against the previous (`worse`, `same`, `better`). A metric counts only when the absolute and relative change both reach the limit (INP 20 ms and 15%, blocked 500 ms and 20%, fps 3 and 10%, device share 10 points); a version with fewer than 3 windows is not judged.
- `userBaseline(summaries)` and `deviationFromBaseline(window, baseline)`: median and MAD per metric (at least 5 samples); robust z `0.6745 * (value - median) / max(MAD, 5% of median, 1)`, positive is worse, "worse than usual" from 3.5.
- `evaluateAlerts(samples, overrides?)` returns `{ rule, severity, evidence }` and writes nothing; the caller decides where it goes.

| Rule            | Fires when                                                                        | Critical                              |
| --------------- | --------------------------------------------------------------------------------- | ------------------------------------- |
| `inp-streak`    | the median INP p75 of each of the last 3 sessions is above 500 ms                 | any is 1000 ms or more                |
| `stalled-time`  | mean blocked ms per minute over the last 3 windows is above 6000                  | 15000 or more                         |
| `memory-leak`   | `heapTrend_mbpm` is 3 or more in the last 5 windows of the last session           | heap peak at 80% of the limit or more |
| `heap-pressure` | headroom 15 or less and trend 1 or more in the last 3 windows of the last session | headroom 5 or less                    |

```ts
import { classifyBottleneck, evaluateAlerts, parseHealthLine } from "@tropicalhub/kit-audit";

const summary = parseHealthLine("saúde do dispositivo t0=3540 secs=60 lt_ms=11800 inp75_ms=420");
if (summary) {
  const verdict = classifyBottleneck(summary);
  console.log(verdict.bottleneck, verdict.confidence, verdict.reasons);
  const alerts = evaluateAlerts([{ sessionId: "sess-abc123", summary }]); // in time order
  console.log(alerts.map((alert) => `${alert.rule}: ${alert.severity}`));
}
```

`createMinuteAggregator({ sessionStartedAt, ... })` is the collector side: feed it `addLongTask`, `addLoaf`, `addInteraction`, `addFrames`, `addMemory`, `addApiCall`, `addProbe`, `addSpan`, `addError` and the like, and `close(now)` returns the window with its verdict. Percentiles use the nearest rank and ignore non-finite values.

## Privacy in code

`sanitizeDeviceSignals(raw)` returns `{ profile, rejected, invalid }`: only keys of the schema pass (a foreign key is listed by name, its value dropped), memory and storage become bands, screen and viewport are rounded, the browser version is the major only, a GPU renderer becomes a family and a class, and an unusable value is listed in `invalid`. `sanitizeResourceName(url, { maxChars, fileOnly })` strips scheme, host, query and hash, redacts, masks every directory that is not a short lowercase word as `_x` and keeps only script and style file names. Labels chosen by the host (`worstTgt`, `actions`) pass `safeLabel`: a letter first, only `A-Z a-z 0-9 _ -`, no run of 5 digits, or they are dropped.

## Reading and storage

With `/hubspot`, `readSessionTelemetry(value, profile?)` returns per session `{ sessionId, startedAt, version, device?, bench?, benchRuns, load?, health }`; lines that do not parse are ignored and a corrupt compressed value gives an empty list. `summarizeAuditLog` does not count `disp`, `bench` and `saude` as events. `createFormatProfile({ labels })` renames labels. The record has a stored budget of 60,000 characters: pruning removes the `saude` lines of sessions without errors first (each stretch becomes the Portuguese line `⋯ N eventos omitidos`), and keeps the first `disp`, the last `bench` and the errors (up to a limit).

With `/otel` and `metrics: true` (off by default; no instrument is created otherwise) each window becomes one histogram sample: `audit.health.inp` (`inp75_ms`), `audit.health.long_task` (`ltP95_ms`), `audit.health.api_call` (`api50_ms`), `audit.health.heap_used` (`heapPk_mb`), `audit.bench.index` (`idx`) and the counter `audit.device.sessions`. Attributes come from closed sets: `audit.device.class`, `audit.bottleneck` and `audit.app.version` (the `appVersions` option, or else the first 20 distinct short versions and the rest `other`). Never `userId`, session, resource name, URL or free text.

## The `th-audit` commands

Run with `npx -p @tropicalhub/kit-audit th-audit <command>`. They only read; nothing is written to HubSpot. An uncollected signal prints "indisponível" (an empty CSV cell) and never breaks a report. The collecting commands share `--from AAAA-MM-DD --to AAAA-MM-DD` (days in the profile's time zone, both included) or `--since 7d` instead, `--ids a,b`, `--limit N` (default 200), `--property`, `--modified-property`, `--object-type` and `--prefix`. The search filters on the object's modification date, then only windows whose time falls in the period count, from objects that have `disp`, `bench` or `saude` lines.

| Command                                                                               | What it does                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `device <objectId> [--user id] [--session id] [--json]`                               | One block per user: class, benchmark, memory, stalls, INP, fps, RTT, probe, probable bottleneck, heaviest scripts, slow actions, cost per row band, comparison with the user's normal, collection policy, initial load.                                                |
| `fleet --from .. --to .. [--csv\|--json\|--html] [--out file] [--sep ;]`              | One row per user, worst first. `--sep` (`;` default, `,`, `\|`, `\t`) only with `--csv`. A CSV text cell starting with `=`, `+`, `-`, `@`, tab or return gets an apostrophe. `--json` and `--html` add the collection policy per user; `--json` also has `gpuTiers`.   |
| `alerts --from .. --to .. [--rules file.json] [--fail-on warning\|critical] [--json]` | Applies `evaluateAlerts` per user. With `--fail-on`, exit code 2 when an alert reaches the level, and 3 when none did but the data is incomplete (search cut by `--limit`, or an unreadable object). `--json` adds `incomplete`, `truncated`, `scanned`, `unreadable`. |
| `compare-versions --from .. --to .. [--json]`                                         | `compareVersions` over every window of the period.                                                                                                                                                                                                                     |
| `calibrate --from .. --to .. [--write] [--json]`                                      | Proposes limits from the real distribution.                                                                                                                                                                                                                            |
| `read <objectId> [--health]`                                                          | A health line and a policy line per session; the `disp`, `bench` and `saude` lines only with `--health`; `--json` carries `telemetry`.                                                                                                                                 |

A record written before `coleta`, `consent` and `phase=load` passes through every command: the policy reads "política não registrada" and the load "indisponível". The GPU tier (`software`, `integrated`, `mobile`, `discrete`, `entry`, `midrange`, `high`, `unknown`) comes from a static pattern table on the stored family and class; a JSON reader must tolerate a tier it does not know. With `ramCap=1` the RAM prints as `8+`.

Fleet score, 0 (healthy) to 100 (worst): the weighted mean of the components present, each from 0 to 1: stalled time (weight 35, 1 at 20% or more), INP p75 (25, 1 at 1000 ms or more), share of time blamed on the device (15), device class (15: A 0, B 0.33, C 0.67, D 1) and median fps (10: 0 at 60, 1 at 15 or less). A missing component's weight is shared among the others; with none the score is "indisponível" and the user goes last. "Worse than usual" compares the user's windows except the last 3 with the median of the last 3. A leak is a median `heapTrend_mbpm` above 3 over the last 5 windows of the last session. The user is the declared `userId` (never verified), else the name label, else `objeto <id>`.

`calibrate` prints p50, p75, p90 and p95 of each signal and proposes a `device` block. It proposes nothing, with exit code 3, under 30 sessions with health windows or with an incomplete reading, and skips a signal with under 20 values. `--write` merges it into the nearest `th-audit.config.json` (creating one if none), keeps every other key and refuses a result that fails validation; a config in the `"th-audit"` field of `package.json` is not written. The proposal sets `thresholds.bottleneck.inp75HighMs` (p90 of INP p75, at least 200), `alertRules.inpStreak.limitMs` (p95), `fpsLow` (p10 of fps), `serverSlowMs` (p90 of server p50, at least 100), `alertRules.stalledTime.limitMsPerMin` (p95, at least 1000), the heap trend of `thresholds.leakTrendMbPerMin` and `alertRules.memoryLeak` (p95, at least 1) and the `deviceClass` cuts (fleet quartiles: A at p75, B at p50, C at p25).

The optional `device` block of `th-audit.config.json` tunes the analyses. With `thresholds.bottleneck` filled, the verdict is recomputed in every window instead of using the stored `bn`. `--rules file.json` has the shape of `alertRules` and replaces the block. An invalid value is a usage error (exit 1) naming the file and the field.

```json
{
  "device": {
    "thresholds": {
      "bottleneck": { "stalledPctHigh": 8 },
      "deviceClass": { "bench": { "a": 160, "b": 90, "c": 45 } },
      "versionCompare": { "minWindows": 5 },
      "deviationZ": 3.5,
      "leakTrendMbPerMin": 3
    },
    "alertRules": { "inpStreak": { "limitMs": 400 }, "memoryLeak": { "enabled": false } },
    "fleetScoreWeights": {
      "stalled": 40,
      "inp": 20,
      "deviceShare": 15,
      "deviceClass": 15,
      "fps": 10
    }
  }
}
```

## Output of the commands

Real output on the simulated records of `fixtures/device-health/` (12 fictional users). The test `src/cli/device-guide.test.ts` fails if a block stops matching what the command prints.

```text
$ th-audit device 7008
Usuário user-08 · objeto 7008 · 4 sessões · 96 janelas · versão 2.14.0, 2.15.0

Dispositivo
  Classe: B (confiança 100%)
  Windows · Chrome 126 · 8 núcleos · 8+ GB de RAM · GPU amd (integrated) · faixa da GPU integrada · tela 1920x1080
  Benchmark: índice 70 (100 é a máquina de referência) · deriva -50% · contenção de CPU: sim

Política de coleta
  política não registrada

Carga inicial
  indisponível

Saúde
  Memória: pico 696 MB · tendência +0,9 MB/min
  Travado: 20,1% do tempo · 11.277 ms por minuto
  Resposta: INP p75 424 ms · p95 1.033 ms · FPS 27,7
  Rede: RTT 45 ms · sonda 118 ms
  Gargalo provável: 100% dispositivo

Scripts mais pesados
  1. main.js: 520.309 ms em 96 janelas
  2. grid.js: 346.879 ms em 96 janelas

Ações lentas (p75)
  save: 1.357 ms (192x)
  add_line: 678 ms (568x)

Custo por faixa de linhas da grade (ms travados por 100 linhas)
  0-50 linhas: 18.019,1 ms (2 janelas)
  50-100 linhas: 16.028,1 ms (24 janelas)
  100-150 linhas: 8.299,9 ms (22 janelas)
  150-250 linhas: 6.693,8 ms (29 janelas)
  250+ linhas: 4.645,9 ms (19 janelas)

Contra o normal dele
  Dentro do normal dele nas últimas janelas.
```

```text
$ th-audit fleet --from 2026-11-01 --to 2026-11-12
Usuário  SO       Navegador    Núcl.  RAM  Classe  Bench  INP p75  Travado  Gargalo disp.  Versão          Sessões  Pontos
-------  -------  -----------  -----  ---  ------  -----  -------  -------  -------------  --------------  -------  ------
user-06  Windows  Chrome 118       2    2       D     28    1.025    28,8%           100%  2.14.0, 2.15.0        4     100
user-08  Windows  Chrome 126       8   8+       B     70      424    20,1%           100%  2.14.0, 2.15.0        4    72,8
user-05  Windows  Chrome 124       4    4       C     65      393    14,2%           100%  2.14.0, 2.15.0        4    65,5
user-12  Android  Chrome 126       8    4       B     71      321    11,6%           100%  2.14.0, 2.15.0        4    52,7
user-11  Windows  Edge 126         4    4       B     84      266     8,6%           100%  2.14.0, 2.15.0        4    45,5
user-04  Windows  Chrome 126       6    4       B     98      249     7,3%           100%  2.14.0, 2.15.0        4      42
user-03  Windows  Edge 126         8   8+       B    127      195     5,1%           100%  2.14.0, 2.15.0        4      36
user-07  Windows  Chrome 126       8   8+       A    152      220     5,7%           100%  2.14.0, 2.15.0        4    32,9
user-09  Windows  Chrome 126       8   8+       B    114      168     2,9%             0%  2.14.0, 2.15.0        4    16,6
user-10  Linux    Firefox 126      8   8+       A    161      165     3,6%             0%  2.14.0, 2.15.0        4    12,3
user-02  macOS    Safari 17       10   8+       A    196      142     2,9%   indisponível  2.14.0, 2.15.0        4    12,2
user-01  Windows  Chrome 126      12   8+       A    204      122     1,7%   indisponível  2.14.0, 2.15.0        4       9

Faixas de GPU: software 1 · integrada 8 · móvel 1 · discreta 2

✅ 12 usuários em 12 objetos (12 lidos). Detalhe de um: th-audit device <objectId> --user <id>
```

```text
$ th-audit alerts --from 2026-11-01 --to 2026-11-12
user-06 · crítico · INP alto por várias sessões seguidas · sessions=3 limit_ms=500 worstMedian_ms=1033
user-06 · crítico · muito tempo travado por minuto · windows=3 limit_msPerMin=6000 mean_msPerMin=25899
user-08 · crítico · muito tempo travado por minuto · windows=3 limit_msPerMin=6000 mean_msPerMin=17330
user-04 · aviso · muito tempo travado por minuto · windows=3 limit_msPerMin=6000 mean_msPerMin=6429
user-05 · aviso · muito tempo travado por minuto · windows=3 limit_msPerMin=6000 mean_msPerMin=10101
user-07 · aviso · memória crescendo (vazamento provável) · windows=5 trendLast_mbpm=23.6 heapShare_pct=54
user-12 · aviso · muito tempo travado por minuto · windows=3 limit_msPerMin=6000 mean_msPerMin=9805

7 alertas em 12 objetos. Nada foi gravado no HubSpot.
```

```text
$ th-audit compare-versions --from 2026-11-01 --to 2026-11-12
Versão  Janelas  INP p50  INP p75  Travado/min p50  Travado/min p75  FPS p50  Gargalo disp.
------  -------  -------  -------  ---------------  ---------------  -------  -------------
2.14.0      576      132      204            2.632            5.183     52,5            68%
2.15.0      576      234      352            4.897            9.921     42,2            78%

2.14.0 para 2.15.0: pior
  INP p75: +148 ms (pior)
  Travado por minuto (p75): +4.738 ms (pior)
  FPS (p50): -10,3 (pior)
  Gargalo no dispositivo: +10,2 pontos (pior)
```
