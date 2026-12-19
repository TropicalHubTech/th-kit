/**
 * Everything the device collector asks of the browser, behind one object so
 * tests inject fakes and a missing API is just a missing member. Nothing here
 * throws: a host without an API simply does not offer it.
 */
import type { AuditTimers } from "../../core/index.ts";
import { uncapturedFetch } from "../fetch-capture.ts";

/** Entry shape of a `PerformanceObserver` list; every member is optional because browsers differ. */
export type PerfEntry = {
  name?: string;
  entryType?: string;
  startTime?: number;
  duration?: number;
  [key: string]: unknown;
};

/** The `PerformanceObserver` class as the collector uses it. */
export type ObserverCtor = (new (callback: (list: { getEntries: () => PerfEntry[] }) => void) => {
  observe: (init: object) => void;
  disconnect: () => void;
}) & {
  supportedEntryTypes?: readonly string[];
};

/** A record of the Compute Pressure API. */
export type PressureRecordLike = {
  source?: string;
  state?: string;
  time?: number;
};

/** The `PressureObserver` class (Compute Pressure API) as the collector uses it. */
export type PressureObserverCtor = (new (callback: (records: PressureRecordLike[]) => void) => {
  observe: (source: "cpu", options?: { sampleInterval?: number }) => Promise<void> | void;
  unobserve: (source: "cpu") => void;
  disconnect: () => void;
}) & { knownSources?: readonly string[] };

/** A report of the Reporting API; only the type and the `id` of its body are ever read. */
export type ReportLike = { type?: string; body?: { id?: unknown } | null };

/** The `ReportingObserver` class as the collector uses it. */
export type ReportingObserverCtor = new (
  callback: (reports: ReportLike[]) => void,
  options: { types: string[]; buffered: boolean },
) => { observe: () => void; disconnect: () => void };

/** The slice of `performance` the collector reads. */
export type PerformanceLike = {
  now: () => number;
  timeOrigin?: number;
  mark?: (name: string) => unknown;
  measure?: (name: string, options?: object) => unknown;
  clearMarks?: (name?: string) => void;
  clearMeasures?: (name?: string) => void;
  getEntriesByType?: (type: string) => PerfEntry[];
  getEntriesByName?: (name: string, type?: string) => PerfEntry[];
  memory?: { usedJSHeapSize?: number; jsHeapSizeLimit?: number };
  measureUserAgentSpecificMemory?: () => Promise<unknown>;
};

/** Connection estimate (`navigator.connection`). */
export type ConnectionLike = {
  effectiveType?: string;
  rtt?: number;
  downlink?: number;
  saveData?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

/** Battery status (`navigator.getBattery()`). */
export type BatteryLike = {
  level?: number;
  charging?: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
};

/** `navigator` with the non-standard members the collector may read. */
export type NavigatorLike = {
  userAgent?: string;
  language?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  onLine?: boolean;
  connection?: ConnectionLike;
  getBattery?: () => Promise<BatteryLike>;
  userAgentData?: {
    brands?: Array<{ brand: string; version: string }>;
    mobile?: boolean;
    platform?: string;
    getHighEntropyValues?: (hints: string[]) => Promise<Record<string, unknown>>;
  };
  storage?: {
    estimate?: () => Promise<{ quota?: number; usage?: number }>;
  };
  permissions?: {
    query?: (descriptor: { name: string }) => Promise<{ state?: string }>;
  };
};

/** Event target used for `window` and `document`. */
export type TargetLike = {
  addEventListener?: (
    type: string,
    listener: (event: Event) => void,
    options?: boolean | { capture?: boolean; passive?: boolean },
  ) => void;
  removeEventListener?: (
    type: string,
    listener: (event: Event) => void,
    options?: boolean | { capture?: boolean },
  ) => void;
};

/** `document` as the collector uses it. */
export type DocumentLike = TargetLike & {
  visibilityState?: string;
  hidden?: boolean;
  wasDiscarded?: boolean;
  documentElement?: ElementLike | null;
  getElementsByTagName?: (name: string) => { length: number };
  createElement?: (tag: string) => unknown;
  readyState?: string;
};

/** `window` as the collector uses it. */
export type WindowLike = TargetLike & {
  innerWidth?: number;
  innerHeight?: number;
  outerWidth?: number;
  devicePixelRatio?: number;
  screen?: {
    width?: number;
    height?: number;
    colorDepth?: number;
  };
  matchMedia?: (query: string) => { matches: boolean };
  crossOriginIsolated?: boolean;
  getScreenDetails?: () => Promise<{ screens?: unknown[] }>;
  location?: { href?: string; origin?: string };
};

/** Minimal element used to walk the DOM and to describe a target. */
export type ElementLike = {
  tagName?: string;
  firstElementChild?: ElementLike | null;
  nextElementSibling?: ElementLike | null;
  parentElement?: ElementLike | null;
  getAttribute?: (name: string) => string | null;
};

/** A WebGL context as the profile reads it (family only). */
export type WebglLike = {
  getExtension: (name: string) => { UNMASKED_RENDERER_WEBGL?: number } | null;
  getParameter: (parameter: number) => unknown;
  getSupportedExtensions?: () => string[] | null;
};

/** Worker surface used by the benchmark. */
export type WorkerLike = {
  postMessage: (message: unknown) => void;
  terminate: () => void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
};

/** Everything the collector reads from the host. Every member except the clocks may be absent. */
export type DeviceEnv = AuditTimers & {
  /** `performance.now()`: high resolution, monotonic. */
  perfNow: () => number;
  performance: PerformanceLike | undefined;
  Observer: ObserverCtor | undefined;
  /** Compute Pressure API (Chromium 125+ on desktop, secure contexts only). */
  PressureObserver: PressureObserverCtor | undefined;
  /** Reporting API observer (Chromium). */
  ReportingObserver: ReportingObserverCtor | undefined;
  navigator: NavigatorLike | undefined;
  document: DocumentLike | undefined;
  window: WindowLike | undefined;
  requestFrame: ((run: () => void) => unknown) | undefined;
  cancelFrame: ((handle: unknown) => void) | undefined;
  requestIdle: ((run: () => void, options?: { timeout: number }) => unknown) | undefined;
  cancelIdle: ((handle: unknown) => void) | undefined;
  /** Creates a worker from source text; `undefined` when `Worker`, `Blob` or object URLs are missing. */
  createWorker: ((source: string) => { worker: WorkerLike; revoke: () => void }) | undefined;
  /** Creates a throwaway WebGL context; `undefined` when there is no canvas or WebGL. */
  createWebgl: (() => { gl: WebglLike; release: () => void } | undefined) | undefined;
  /** The `fetch` that the audit does not capture. */
  fetch: ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) | undefined;
};

const host = globalThis as unknown as Record<string, unknown>;

function fromHost<T>(name: string): T | undefined {
  try {
    return host[name] as T | undefined;
  } catch {
    return undefined;
  }
}

function defaultCreateWorker(): DeviceEnv["createWorker"] {
  const WorkerCtor = fromHost<new (url: string) => WorkerLike>("Worker");
  const BlobCtor = fromHost<new (parts: string[], options: object) => unknown>("Blob");
  const urlApi = fromHost<{
    createObjectURL?: (blob: unknown) => string;
    revokeObjectURL?: (url: string) => void;
  }>("URL");
  if (!WorkerCtor || !BlobCtor || !urlApi?.createObjectURL) return undefined;
  return (source) => {
    const url = urlApi.createObjectURL!(new BlobCtor([source], { type: "text/javascript" }));
    const revoke = () => urlApi.revokeObjectURL?.(url);
    try {
      return { worker: new WorkerCtor(url), revoke };
    } catch (error) {
      revoke();
      throw error;
    }
  };
}

function defaultCreateWebgl(): DeviceEnv["createWebgl"] {
  const doc = fromHost<DocumentLike>("document");
  if (typeof doc?.createElement !== "function") return undefined;
  return () => {
    const canvas = doc.createElement!("canvas") as {
      getContext?: (type: string) => unknown;
      width: number;
      height: number;
    } | null;
    const gl = (canvas?.getContext?.("webgl") ?? canvas?.getContext?.("experimental-webgl")) as
      | WebglLike
      | null
      | undefined;
    if (!gl || typeof gl.getParameter !== "function") return undefined;
    return {
      gl,
      release: () => {
        try {
          (
            gl as unknown as {
              getExtension: (name: string) => { loseContext?: () => void } | null;
            }
          )
            .getExtension("WEBGL_lose_context")
            ?.loseContext?.();
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        } catch {
          // Nothing to release.
        }
      },
    };
  };
}

/** Reads the real browser, lets `overrides` replace any member (tests), and binds the clocks. */
export function resolveDeviceEnv(
  timers: AuditTimers,
  overrides: Partial<DeviceEnv> = {},
): DeviceEnv {
  const performanceApi = fromHost<PerformanceLike>("performance");
  const frame = fromHost<(run: () => void) => unknown>("requestAnimationFrame");
  const cancelFrame = fromHost<(handle: unknown) => void>("cancelAnimationFrame");
  const idle =
    fromHost<(run: () => void, options?: { timeout: number }) => unknown>("requestIdleCallback");
  const cancelIdle = fromHost<(handle: unknown) => void>("cancelIdleCallback");
  const base: DeviceEnv = {
    ...timers,
    perfNow: () => (performanceApi ? performanceApi.now() : timers.now()),
    performance: performanceApi,
    Observer: fromHost<ObserverCtor>("PerformanceObserver"),
    PressureObserver: fromHost<PressureObserverCtor>("PressureObserver"),
    ReportingObserver: fromHost<ReportingObserverCtor>("ReportingObserver"),
    navigator: fromHost<NavigatorLike>("navigator"),
    document: fromHost<DocumentLike>("document"),
    window: fromHost<WindowLike>("window"),
    requestFrame: frame ? (run) => frame(run) : undefined,
    cancelFrame: cancelFrame ? (handle) => cancelFrame(handle) : undefined,
    requestIdle: idle ? (run, options) => idle(run, options) : undefined,
    cancelIdle: cancelIdle ? (handle) => cancelIdle(handle) : undefined,
    createWorker: defaultCreateWorker(),
    createWebgl: defaultCreateWebgl(),
    // Resolved at each call: the capture may be installed after this object.
    fetch: fromHost<typeof fetch>("fetch")
      ? (input, init) => uncapturedFetch()(input, init)
      : undefined,
  };
  return { ...base, ...overrides };
}

/** Whether the page is hidden right now. */
export function isHidden(env: DeviceEnv): boolean {
  const doc = env.document;
  return doc?.visibilityState === "hidden" || doc?.hidden === true;
}

/** Runs `run` when the browser is idle (or after a short wait when there is no idle callback); returns the cancel function. */
export function whenIdle(env: DeviceEnv, run: () => void, timeoutMs = 2_000): () => void {
  if (env.requestIdle) {
    const handle = env.requestIdle(run, { timeout: timeoutMs });
    return () => env.cancelIdle?.(handle);
  }
  const handle = env.setTimer(run, 50);
  return () => env.clearTimer(handle);
}

/**
 * Calls `done(performanceNow)` after the next painted frame (a double
 * `requestAnimationFrame`); a hidden page paints nothing, so it answers on a
 * zero timer. Returns the cancel function.
 */
export function afterNextPaint(env: DeviceEnv, done: (paintedAt: number) => void): () => void {
  if (!env.requestFrame || isHidden(env)) {
    const handle = env.setTimer(() => done(env.perfNow()), 0);
    return () => env.clearTimer(handle);
  }
  let first: unknown;
  let second: unknown;
  let cancelled = false;
  first = env.requestFrame(() => {
    if (cancelled) return;
    second = env.requestFrame!(() => {
      if (!cancelled) done(env.perfNow());
    });
  });
  return () => {
    cancelled = true;
    env.cancelFrame?.(first);
    env.cancelFrame?.(second);
  };
}

/**
 * Starts a `PerformanceObserver` for one entry type; `undefined` when the
 * browser does not offer the type. Entries that started before `since` (the
 * moment the current run was allowed to collect) are dropped, and a run that
 * began after the start of the page never asks for the buffered past.
 */
export function observeEntries(
  env: DeviceEnv,
  type: string,
  onEntries: (entries: PerfEntry[]) => void,
  extra: object = { buffered: true },
  since = 0,
): (() => void) | undefined {
  const Observer = env.Observer;
  if (!Observer) return undefined;
  try {
    if (Observer.supportedEntryTypes?.includes(type) === false) return undefined;
    const observer = new Observer((list) => {
      const entries = list.getEntries();
      onEntries(
        since > 0
          ? entries.filter(
              (entry) =>
                entry.startTime === undefined ||
                !Number.isFinite(entry.startTime) ||
                entry.startTime >= since,
            )
          : entries,
      );
    });
    observer.observe({
      type,
      ...extra,
      ...(since > 0 ? { buffered: false } : {}),
    });
    return () => {
      try {
        observer.disconnect();
      } catch {
        // Nothing to undo.
      }
    };
  } catch {
    return undefined;
  }
}

/** Adds a listener and returns the function that removes it; a target without `addEventListener` is ignored. */
export function listen(
  target: TargetLike | undefined,
  type: string,
  listener: (event: Event) => void,
  options?: { capture?: boolean; passive?: boolean },
): () => void {
  if (typeof target?.addEventListener !== "function") return () => undefined;
  target.addEventListener(type, listener, options);
  return () => target.removeEventListener?.(type, listener, options);
}

/** A finite number, or `undefined`. */
export function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** A non-empty string, or `undefined`. */
export function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
