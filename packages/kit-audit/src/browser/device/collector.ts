/**
 * The device collector: starts the groups the options turn on, closes one
 * window per minute into one `health` line (never more), writes the `device`
 * line once and the `bench` line at most once an hour, raises alerts, and
 * measures its own cost. Everything is removed by `stop()`.
 */
import {
  AUDIT_LIMITS,
  createMinuteAggregator,
  degradeHealthSummary,
  evaluateAlerts,
  formatDeviceLine,
  formatHealthLine,
  formatHealthLines,
  type AlertSample,
  type AuditKind,
  type AuditTimers,
  type HealthSummary,
  type MinuteAggregator,
} from "../../core/index.ts";
import { deviceHealthPtBR } from "../../core/locale/pt-br.ts";
import { installBenchmark, type BenchInstalled } from "./bench.ts";
import { resolveDeviceEnv, whenIdle, type DeviceEnv } from "./env.ts";
import { GROUP_INSTALLERS } from "./groups.ts";
import { collectPtBR } from "./locale.ts";
import { createDriftSampler, createPageState, POWER_SAVER_LATE_MS } from "./page-state.ts";
import { collectProfile } from "./profile.ts";
import {
  DEVICE_GROUPS,
  type CollectorHooks,
  type DeviceAudit,
  type DeviceGroup,
  type DeviceOptions,
  type GroupContext,
  type Installed,
  type TabWindow,
} from "./types.ts";

/** What the collector needs from the audit. */
export type DeviceCollectorArgs = {
  options: DeviceOptions;
  timers: AuditTimers;
  /** Writes a line; the recorder redacts and caps it. */
  record: (kind: AuditKind, text: string) => void;
  /** Events waiting to be sent; drives degradation when the buffer fills. */
  buffered: () => number;
  sessionId: string;
  /** Epoch ms the session opened; `t0` counts from it. */
  sessionStartedAt: number;
  /** Version of the host app, used when `appVersion` is not given. */
  version: string;
  /** Remote switch of the audit; `false` pauses heavy work and writing. */
  enabled?: (() => boolean) | undefined;
  /** Starts as if the user had already revoked consent (set by the lazy loader when a revocation happened before the module arrived): nothing is collected and no run reads the past of the page until `setConsent(true)`. */
  startDenied?: boolean;
};

/** A running collector. */
export type DeviceCollector = {
  handle: DeviceAudit;
  hooks: CollectorHooks;
  /** Closes the current window into a line now (before delivery on page close); ignores windows under 5 s. */
  flushWindow: () => void;
  stop: () => void;
};

const MIN_FLUSH_SECS = 5;
const PROFILE_RETRY_MS = 30_000;
const FULL_WINDOW_SECS = 20;
const PROFILE_DELAY_MS = 1_000;
const BENCH_WAIT_MS = 30_000;
const DEFAULT_SELF_BUDGET_MS = 400;
const BUFFER_PRESSURE = 0.75;
const BUFFER_LINE_MAX_CHARS = 150;
const ALERT_HISTORY = 12;

/** Short stable names of the groups, as written in `coleta`. */
const GROUP_NAMES: Record<DeviceGroup, string> = {
  profile: "perfil",
  benchmark: "bench",
  health: "saude",
  memory: "mem",
  longTasks: "travas",
  responsiveness: "resp",
  fluidity: "fluidez",
  vitals: "vitais",
  navigation: "carga",
  network: "rede",
  energy: "energia",
  tabState: "aba",
  dom: "dom",
  errors: "erros",
  correlation: "corr",
  probe: "sonda",
  gpu: "gpu",
  cpuPressure: "cpuPress",
  reports: "reports",
};

/** Groups only an explicit `groups.x: true` turns on (never `allGroups`). */
const EXPLICIT_GROUPS: readonly DeviceGroup[] = ["gpu", "cpuPressure", "reports"];

/** Whether a group collects: only when asked (`groups.x: true`, or `allGroups` and not switched off); `probe` also needs its option. */
export function groupIsOn(options: DeviceOptions, group: DeviceGroup): boolean {
  if (options.enabled === false) return false;
  if (group === "probe" && options.probe === undefined) return false;
  // These are explicit opt-ins, never part of `allGroups`.
  if (EXPLICIT_GROUPS.includes(group)) return options.groups?.[group] === true;
  return options.groups?.[group] ?? options.allGroups === true;
}

/** Resources of one running period (between a consent and its revocation). */
type Run = {
  env: DeviceEnv;
  aggregator: MinuteAggregator;
  ctx: GroupContext;
  active: Installed[];
  bench: BenchInstalled | undefined;
  cancels: Array<() => void>;
  windowSelfMs: number;
  lastCloseAt: number | undefined;
  tab: TabWindow;
  /** Writes the policy line now when it is still waiting for a late refusal (page close must not lose it). */
  flushPolicy?: (() => void) | undefined;
};

/** Starts the collector. Never throws; with no group on it does nothing at all (no timer, no listener, no browser API). */
export function startDeviceCollector(args: DeviceCollectorArgs): DeviceCollector {
  const { options, timers } = args;
  const hooks: CollectorHooks = {};
  const enabledGroups = DEVICE_GROUPS.filter(
    (group) =>
      groupIsOn(options, group) &&
      (group !== "gpu" || groupIsOn(options, "profile")) &&
      // The two signals that feed the minute line need the master group.
      ((group !== "cpuPressure" && group !== "reports") || groupIsOn(options, "health")),
  );
  if (enabledGroups.length === 0) {
    return {
      handle: { recordFull: () => undefined, setConsent: () => undefined },
      hooks,
      flushWindow: () => undefined,
      stop: () => undefined,
    };
  }
  const on = (group: DeviceGroup): boolean => enabledGroups.includes(group);
  const coleta = enabledGroups.map((group) => GROUP_NAMES[group]);
  const locale = options.locale ?? deviceHealthPtBR;
  const collectLocale = options.collectLocale ?? collectPtBR;
  const intervalMs = Math.max(5, options.summaryIntervalSecs ?? 60) * 1000;
  const budgetMs = options.selfBudgetMs ?? DEFAULT_SELF_BUDGET_MS;

  let stopped = false;
  let run: Run | undefined;
  /** Last known answer of the consent gate. */
  let granted = false;
  /** The user's own revocation through `setConsent(false)`: wins over `consent()`. */
  let manuallyDenied = args.startDenied === true;
  /** `false` once consent was ever denied or unknown: a later run must not read the past of the page. */
  let consentSinceStart = true;
  let consentInFlight: Promise<boolean> | undefined;
  let fullUntil: number | undefined;
  let tickTimer: unknown;
  let deviceWritten = false;
  /** Groups whose browser API was missing or refused (written to `na`). */
  const unavailableGroups = new Set<string>();
  let lastFlushAt: number | undefined;
  const history: AlertSample[] = [];
  const firing = new Set<string>();

  const isFull = (): boolean => fullUntil !== undefined && timers.now() < fullUntil;
  const isPaused = (): boolean => {
    try {
      return args.enabled?.() === false;
    } catch {
      return false;
    }
  };

  /** Applies a new answer of the gate: a `false` uninstalls everything on the spot, a `true` starts a run. */
  function applyConsent(allowed: boolean): void {
    if (stopped) return;
    if (!allowed) consentSinceStart = false;
    if (allowed === granted && (!allowed || run)) return;
    granted = allowed;
    if (!allowed) {
      deviceWritten = false;
      halt();
    } else if (!run) {
      start();
    }
  }

  /**
   * Asks the gate. A boolean answer is applied at once; a promise keeps the
   * last known answer until it settles and applies it then. Never throws.
   */
  function readConsent(): boolean | Promise<boolean> {
    if (stopped) return false;
    if (manuallyDenied) {
      applyConsent(false);
      return false;
    }
    if (!options.consent) {
      applyConsent(true);
      return true;
    }
    let answer: unknown;
    try {
      answer = options.consent();
    } catch {
      applyConsent(false);
      return false;
    }
    if (typeof answer === "boolean") {
      applyConsent(answer);
      return answer;
    }
    if (
      typeof answer === "object" &&
      answer !== null &&
      typeof (answer as { then?: unknown }).then === "function"
    ) {
      if (!run) consentSinceStart = false;
      consentInFlight ??= Promise.resolve(answer as Promise<unknown>)
        .then(
          (value) => value === true,
          () => false,
        )
        .then((value) => {
          consentInFlight = undefined;
          const allowed = value && !manuallyDenied && !stopped;
          applyConsent(allowed);
          return allowed;
        });
      return consentInFlight;
    }
    applyConsent(false);
    return false;
  }

  /** The gate right now: synchronous, using the last known answer while a promise is pending. */
  function allowedNow(): boolean {
    const answer = readConsent();
    return typeof answer === "boolean" ? answer : granted;
  }

  /** The only way a line reaches the audit: gate, remote switch and run are checked at the moment of writing. */
  function emit(current: Run, kind: AuditKind, text: string): boolean {
    if (run !== current || !allowedNow()) return false;
    // Reading the gate may have revoked it and uninstalled this run.
    if (run !== current || isPaused()) return false;
    args.record(kind, text);
    return true;
  }

  function writeHealth(current: Run, summary: HealthSummary): void {
    const pressured = args.buffered() >= AUDIT_LIMITS.bufferEvents * BUFFER_PRESSURE;
    if (!pressured) {
      for (const line of formatHealthLines(summary, locale)) {
        emit(current, "health", line);
      }
      return;
    }
    // Under buffer pressure the minute stays one short line.
    const degraded = degradeHealthSummary(summary, {
      sentence: locale.health,
      maxChars: BUFFER_LINE_MAX_CHARS,
      reason: "buffer",
    });
    emit(current, "health", formatHealthLine({ ...degraded, degraded: "buffer" }, locale));
  }

  function evaluate(summary: HealthSummary): void {
    if (!options.onAlert) return;
    history.push({ sessionId: args.sessionId, summary });
    if (history.length > ALERT_HISTORY) history.shift();
    let alerts;
    try {
      alerts = evaluateAlerts(history, options.alertRules);
    } catch {
      return;
    }
    const current = new Set<string>();
    for (const alert of alerts) {
      const key = `${alert.rule}:${alert.severity}`;
      current.add(key);
      if (firing.has(key)) continue;
      try {
        options.onAlert(alert);
      } catch {
        // The host's handler never reaches the page.
      }
    }
    firing.clear();
    for (const key of current) firing.add(key);
  }

  function closeWindow(current: Run, minSecs: number): void {
    const at = current.env.now();
    const elapsedSecs = Math.round((at - (current.lastCloseAt ?? args.sessionStartedAt)) / 1000);
    if (elapsedSecs < minSecs) return;
    if (fullUntil !== undefined && !isFull()) fullUntil = undefined;
    current.lastCloseAt = at;
    current.tab = current.ctx.page.takeWindow();
    for (const installed of current.active) {
      if (installed.beforeClose) current.ctx.guard(() => installed.beforeClose!());
    }
    const summary = current.aggregator.close(at);
    current.windowSelfMs = 0;
    if (!summary || isPaused()) return;
    // A base-mode minute with the tab hidden the whole time says nothing: not written.
    if (summary.rec !== "full" && current.tab.visibleSecs === 0 && current.tab.hiddenSecs > 0) {
      return;
    }
    current.ctx.guard(() => {
      writeHealth(current, summary);
      evaluate(summary);
    });
  }

  /** Installs everything the options asked for; called when the consent allows. */
  function start(): void {
    if (stopped || run) return;
    unavailableGroups.clear();
    const env = resolveDeviceEnv(timers, options.env);
    const aggregator = createMinuteAggregator({
      sessionStartedAt: args.sessionStartedAt,
      windowStartedAt: env.now(),
      appVersion: options.appVersion ?? args.version,
      ...(options.thresholds ? { thresholds: options.thresholds } : {}),
    });
    // A request for full recording made before the gate answered applies now.
    if (isFull() && fullUntil !== undefined) {
      aggregator.setRecording("full", Math.round((fullUntil - args.sessionStartedAt) / 1000));
    }
    const page = createPageState(env, {
      watchBattery: on("energy") || on("benchmark"),
      // Visibility feeds the tab time of the health line; activity only the benchmark and the probe (they wait for an idle page).
      watchVisibility: on("health") || on("tabState"),
      watchActivity: on("benchmark") || on("probe"),
    });
    const drift = createDriftSampler(env);
    const current: Run = {
      env,
      aggregator,
      active: [],
      bench: undefined,
      cancels: [],
      windowSelfMs: 0,
      lastCloseAt: undefined,
      tab: { visibleSecs: 0, hiddenSecs: 0, backgrounded: 0 },
      ctx: undefined as unknown as GroupContext,
    };
    const guard = <T>(fn: () => T): T | undefined => {
      const startedAt = env.perfNow();
      try {
        return fn();
      } catch {
        return undefined;
      } finally {
        const spent = Math.max(0, env.perfNow() - startedAt);
        current.windowSelfMs += spent;
        aggregator.addSelfCost(spent);
      }
    };
    current.ctx = {
      env,
      aggregator,
      options,
      guard,
      since: !options.consent || consentSinceStart ? 0 : Math.max(1, env.perfNow()),
      isFull,
      isOverBudget: () => current.windowSelfMs > budgetMs,
      isPaused,
      record: (kind, text) => {
        emit(current, kind, text);
      },
      page,
      tabWindow: () => current.tab,
      hooks,
      markUnavailable: (name) => {
        unavailableGroups.add(name);
      },
      drift,
      locale,
      collectLocale,
    };
    run = current;
    const ctx = current.ctx;

    current.cancels.push(() => page.stop());
    if (on("health")) {
      for (const group of DEVICE_GROUPS) {
        const install = GROUP_INSTALLERS[group];
        if (!install || !on(group)) continue;
        try {
          current.active.push(install(ctx));
        } catch {
          // A group that fails to start is simply absent.
        }
      }
    }
    if (on("benchmark")) {
      current.bench = installBenchmark(ctx);
      current.cancels.push(() => current.bench?.stop());
    }
    if (!deviceWritten) {
      if (on("profile")) {
        const releaseDrift = drift.acquire();
        current.cancels.push(releaseDrift);
        scheduleProfile(current, PROFILE_DELAY_MS, releaseDrift);
      } else {
        // The record always says what policy applied, even when the profile itself is off.
        const writePolicy = (): void => {
          guard(() => {
            const line = formatDeviceLine(
              {
                coleta,
                consent: options.consent ? "on" : "none",
                ...(unavailableGroups.size > 0 ? { na: [...unavailableGroups] } : {}),
              },
              locale,
            );
            if (emit(current, "device", line)) deviceWritten = true;
          });
        };
        if (on("cpuPressure")) {
          // The browser may refuse the observation a moment after it starts; the policy line waits to say so in `na`.
          const timer = env.setTimer(() => {
            current.flushPolicy = undefined;
            writePolicy();
          }, PROFILE_DELAY_MS);
          current.cancels.push(() => env.clearTimer(timer));
          // A page that closes before the timer still states its policy, just without the late `na`.
          current.flushPolicy = () => {
            current.flushPolicy = undefined;
            env.clearTimer(timer);
            writePolicy();
          };
        } else writePolicy();
      }
    }
  }

  /** Writes the profile after a delay, when the browser is idle; tries again later while the remote switch is off or the write fails. */
  function scheduleProfile(current: Run, delayMs: number, releaseDrift: () => void): void {
    const { env } = current;
    const timer = env.setTimer(() => {
      current.cancels.push(
        whenIdle(env, () => {
          if (run !== current) return;
          if (isPaused()) {
            scheduleProfile(current, PROFILE_RETRY_MS, releaseDrift);
            return;
          }
          void writeProfile(current)
            .catch(() => undefined)
            .then(() => {
              if (run === current && !deviceWritten) {
                scheduleProfile(current, PROFILE_RETRY_MS, releaseDrift);
              } else releaseDrift();
            });
        }),
      );
    }, delayMs);
    current.cancels.push(() => env.clearTimer(timer));
  }

  async function writeProfile(current: Run): Promise<void> {
    const { env } = current;
    const consent = options.consent ? "on" : "none";
    let benchIndex: number | undefined;
    if (current.bench) {
      let waitHandle: unknown;
      const wait = new Promise<undefined>((resolve) => {
        waitHandle = env.setTimer(() => resolve(undefined), BENCH_WAIT_MS);
      });
      benchIndex = await Promise.race([current.bench.first, wait]);
      env.clearTimer(waitHandle);
    }
    if (run !== current || isPaused()) return;
    const late = current.ctx.drift.visibleMedianMs();
    let line: string;
    try {
      const profile = await collectProfile(env, {
        benchIndex,
        powerSaverSuspected: late === undefined ? undefined : late >= POWER_SAVER_LATE_MS,
        recording: isFull() ? "full" : "base",
        coleta,
        consent,
        gpu: on("gpu"),
        unavailable: [...unavailableGroups],
      });
      line = formatDeviceLine(profile, locale);
    } catch {
      // A browser that fails the read still states the policy that applied.
      line = formatDeviceLine(
        {
          coleta,
          consent,
          ...(unavailableGroups.size > 0 ? { na: [...unavailableGroups] } : {}),
        },
        locale,
      );
    }
    if (run !== current) return;
    current.ctx.guard(() => {
      if (emit(current, "device", line)) deviceWritten = true;
    });
  }

  /** Uninstalls everything of the current run; nothing is written. */
  function halt(): void {
    const current = run;
    if (!current) return;
    run = undefined;
    for (const installed of current.active) installed.stop();
    for (const cancel of current.cancels.splice(0)) cancel();
  }

  function scheduleTick(): void {
    if (stopped) return;
    // One chain only: a window already scheduled is replaced, never doubled.
    timers.clearTimer(tickTimer);
    const ms = isFull() ? FULL_WINDOW_SECS * 1000 : intervalMs;
    tickTimer = timers.setTimer(() => void tick(), ms);
  }

  /** One window: ask the consent again, then close the window (or resume, or uninstall). */
  async function tick(): Promise<void> {
    const hadRun = run !== undefined;
    const allowed = await readConsent();
    if (stopped) return;
    if (allowed && hadRun && run) closeWindow(run, 1);
    scheduleTick();
  }

  const control = (minutes: number): void => {
    if (stopped || !Number.isFinite(minutes) || minutes <= 0) return;
    fullUntil = timers.now() + Math.min(minutes, 120) * 60_000;
    // Without a run yet (the gate has not answered) the request waits for it.
    run?.aggregator.setRecording("full", Math.round((fullUntil - args.sessionStartedAt) / 1000));
    scheduleTick();
  };

  const setConsent = (allowed: boolean): void => {
    if (stopped) return;
    manuallyDenied = allowed !== true;
    void readConsent();
  };

  // ---- startup ------------------------------------------------------------
  void readConsent();
  scheduleTick();
  try {
    options.recordFull?.(control);
  } catch {
    // The host's wiring never reaches the page.
  }

  return {
    handle: { recordFull: control, setConsent },
    hooks,
    flushWindow: () => {
      const current = run;
      if (!current || !allowedNow() || run !== current) return;
      current.flushPolicy?.();
      // Page-close cycles (back/forward cache) never write a line each time.
      const at = timers.now();
      if (lastFlushAt !== undefined && at - lastFlushAt < intervalMs / 2) return;
      const before = current.lastCloseAt;
      closeWindow(current, MIN_FLUSH_SECS);
      if (current.lastCloseAt !== before) lastFlushAt = at;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      timers.clearTimer(tickTimer);
      halt();
    },
  };
}
