/** Public options and handle of the device profile and health collection (opt-in, off by default). */
import type {
  AlertRuleOverrides,
  AuditKind,
  BottleneckThresholds,
  DeviceHealthLocale,
  HealthAlert,
  MinuteAggregator,
} from "../../core/index.ts";
import type { DeviceEnv } from "./env.ts";
import type { CollectLocale } from "./locale.ts";

/** Names of the switchable groups of signals; see the table in the README of `audit-browser`. */
export const DEVICE_GROUPS = [
  "profile",
  "benchmark",
  "health",
  "memory",
  "longTasks",
  "responsiveness",
  "fluidity",
  "vitals",
  "navigation",
  "network",
  "energy",
  "tabState",
  "dom",
  "errors",
  "correlation",
  "probe",
  "gpu",
  "cpuPressure",
  "reports",
] as const;

/** One group of signals. */
export type DeviceGroup = (typeof DEVICE_GROUPS)[number];

/** Fixed light probe to the host's own API. */
export type DeviceProbeOptions = {
  /** Path of the host's own API (no host, no query), or a function that returns it. An absolute URL is accepted only when its origin is in `allowedOrigins`. Anything else is refused. */
  url: string | (() => string);
  /** Origins (`https://api.example.com`; `http` only on localhost) the probe may call when `url` is absolute. Sent without credentials, redirects are never followed, query and fragment are dropped, nothing about the host is recorded. The API must answer CORS for the page origin (and `Timing-Allow-Origin` for server times). Default: none (own origin only). */
  allowedOrigins?: readonly string[];
  /** Seconds between probes, only while the page is visible, online and idle. Default: 30. */
  intervalSecs?: number;
  /** `GET` or `HEAD`; never a body, never extra credentials. Default: `GET`. */
  method?: "GET" | "HEAD";
  /** Give up after this many ms. Default: 4000. */
  timeoutMs?: number;
};

/** Options of the `device` module of `startBrowserAudit`. */
export type DeviceOptions = {
  /** Master switch. Default: `true` once the `device` option is given. */
  enabled?: boolean;
  /** Per-group switches. Every group starts OFF: only a group set to `true` collects anything, and with none on nothing is collected and no browser API is touched. `probe` also needs the `probe` option; the explicit opt-ins are never turned on by `allGroups`: `gpu` (GPU family, read through a throwaway WebGL context; needs `profile`), `cpuPressure` (CPU pressure state from the Compute Pressure API; needs `health`) and `reports` (counts of browser intervention and deprecation reports; needs `health`). */
  groups?: Partial<Record<DeviceGroup, boolean>>;
  /** Turns every group on (a deliberate shortcut: use it only with a privacy notice to the user); a group set to `false` in `groups` stays off. */
  allGroups?: boolean;
  /**
   * Consent gate, asked before anything is collected, at every window and again right before every line is written. A boolean answer takes effect at once; a promise counts as "last known answer" until it settles, and a `false` closes the gate the moment it does. `false`, a throw or a rejection means nothing is collected or written and everything is uninstalled; `true` again resumes. For an immediate revocation use `audit.device.setConsent(false)`. Default: no gate.
   */
  consent?: () => boolean | Promise<boolean>;
  /** Seconds covered by each `health` line. Default: 60. */
  summaryIntervalSecs?: number;
  /** Seconds between samples of memory and DOM (the rest is event driven). Default: 15 for memory, 60 for the DOM. */
  sampleIntervalSecs?: number;
  /** Returns how many rows the screen's grid shows now, or `undefined`. The library does not know the grid. */
  gridRows?: () => number | undefined;
  /** Fixed light probe (group `probe`); without it the group stays off. */
  probe?: DeviceProbeOptions;
  /** Called with each alert `evaluateAlerts` raises when a window closes; never throws into the page. */
  onAlert?: (alert: HealthAlert) => void;
  /** Overrides of the default alert rules. */
  alertRules?: AlertRuleOverrides;
  /** Receives the on-demand controller once, so the host can wire it to a remote switch: `control(10)` records everything for 10 minutes. */
  recordFull?: (control: (minutes: number) => void) => void;
  /** Short version of the host app, written in each `health` line. Default: the audit `version`. */
  appVersion?: string;
  /** Overrides of the limits behind the device/network/server verdict. */
  thresholds?: Partial<BottleneckThresholds>;
  /** Sentences of the `device`, `bench` and `health` lines. Default: pt-BR. */
  locale?: DeviceHealthLocale;
  /** Sentences of the load-timing lines. Default: pt-BR. */
  collectLocale?: CollectLocale;
  /** Most ms the collector itself may spend in one window before it stops optional sampling. Default: 400. */
  selfBudgetMs?: number;
  /** Replaces members of the browser environment (tests). */
  env?: Partial<DeviceEnv>;
};

/** What the page can ask of a running collector. */
export type DeviceAudit = {
  /** Immediate revocation (`false`) or return of the user's choice (`true`): `false` stops every group, timer, worker and observer on the spot and nothing more is written, whatever `consent()` says, until `true` is passed again. */
  setConsent: (allowed: boolean) => void;
  /** Records every group with denser sampling for `minutes` minutes (lines carry `rec=full`); afterwards the collector goes back to `base`. */
  recordFull: (minutes: number) => void;
};

/** A signal collector that can be stopped and asked to publish its last values before a window closes. */
export type Installed = {
  stop: () => void;
  /** Called right before the window closes: set snapshots, flush partial counters. */
  beforeClose?: () => void;
};

/** Services the collector hands to every group. */
export type GroupContext = {
  env: DeviceEnv;
  aggregator: MinuteAggregator;
  options: DeviceOptions;
  /** Runs `fn` swallowing errors and charging its time to `self_ms`. */
  guard: <T>(fn: () => T) => T | undefined;
  /** `performance.now()` from which this run may collect: `0` only when consent held from the start of the page; otherwise the moment this run began. Entries that started earlier are never used. */
  since: number;
  /** `true` while on-demand recording is in force (denser sampling). */
  isFull: () => boolean;
  /** `true` once the self-cost budget of the window is spent: optional sampling should pause. */
  isOverBudget: () => boolean;
  /** `true` when the remote switch is off: heavy work waits. */
  isPaused: () => boolean;
  /** Writes one line to the audit (already redacted by the recorder). */
  record: (kind: AuditKind, text: string) => void;
  /** Visibility and activity of the page. */
  page: PageState;
  /** Visible and hidden seconds and background count of the window being closed (filled by the collector right before `beforeClose`). */
  tabWindow: () => TabWindow;
  /** Entry points the groups fill in so the browser adapter can feed them. */
  hooks: CollectorHooks;
  /** A group whose browser API is missing or was refused says so here: its name goes to `na` of the `device` line, nothing is thrown. */
  markUnavailable: (name: string) => void;
  /** Sampler of timer lateness, shared by the groups that need it. */
  drift: DriftSampler;
  locale: DeviceHealthLocale;
  collectLocale: CollectLocale;
};

/** Visible and hidden time of one window. */
export type TabWindow = {
  visibleSecs: number;
  hiddenSecs: number;
  backgrounded: number;
};

/** A finished `fetch` or XHR call, as the capture reports it to the collector (times on the audit clock). */
export type CallTiming = {
  method: string;
  /** Path without query: the only part of the URL that is ever used. */
  path: string;
  /** Full URL, used only to find the matching resource timing entry; never stored or written. */
  url: string;
  status: number;
  /** When the call started and ended, in epoch ms. */
  startedAt: number;
  endedAt: number;
};

/** Entry points the groups register; the collector forwards the adapter's events to them. */
export type CollectorHooks = {
  onCall?: (call: CallTiming) => void;
  onError?: (kind: "js" | "rejection" | "resource") => void;
  onSpan?: (label: string, startedAt: number) => void;
  /** True for the probe's own URL, so the capture never reports it as an API call. */
  ignoreUrl?: (url: string) => boolean;
  /** Set by the `cpuPressure` group: the CPU pressure state known right now, or `undefined` when it is not known (the benchmark then falls back to its own drift). */
  cpuPressureNow?: () => "nominal" | "fair" | "serious" | "critical" | undefined;
};

/** Visibility, activity and battery facts several groups read. */
export type PageState = {
  isHidden: () => boolean;
  /** Milliseconds since the last click, key or pointer press (the page counts as idle when it is large). */
  idleForMs: () => number;
  /** Takes the visible and hidden seconds and background count since the last call. */
  takeWindow: () => TabWindow;
  /** Battery level in percent and charging flag, when the browser offers them. */
  battery: () => { levelPct?: number; charging?: boolean };
  stop: () => void;
};

/** Measures how late timers fire. */
export type DriftSampler = {
  /** Starts ticking if nobody else does; returns the release function. */
  acquire: () => () => void;
  /** Median lateness in ms of the last ticks taken while visible, or `undefined` without enough ticks. */
  visibleMedianMs: () => number | undefined;
  /** Median lateness in ms of the last ticks taken while hidden. */
  hiddenMedianMs: () => number | undefined;
};

/** Installer of one group; it returns what stops it and what runs before each window closes. */
export type GroupInstaller = (ctx: GroupContext) => Installed;
