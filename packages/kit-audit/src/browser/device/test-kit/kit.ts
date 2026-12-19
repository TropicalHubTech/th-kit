/** Fake browser for the device tests: a controllable clock, timers, frames, observers and event targets. */
import type { AuditKind } from "../../../core/index.ts";
import type {
  DeviceEnv,
  DocumentLike,
  PerfEntry,
  PerformanceLike,
  PressureObserverCtor,
  PressureRecordLike,
  ReportingObserverCtor,
  ReportLike,
  WindowLike,
  WorkerLike,
} from "../env.ts";

/** Epoch ms at time zero of the fake clock. */
export const EPOCH = 1_700_000_000_000;

/** Timers, frames and idle callbacks driven by hand. */
export function createFakeClock() {
  let time = 0;
  let sequence = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const frames = new Map<number, () => void>();
  const clock = {
    get time() {
      return time;
    },
    set time(value: number) {
      time = value;
    },
    timers,
    frames,
    now: () => EPOCH + time,
    perfNow: () => time,
    setTimer: (run: () => void, ms: number): unknown => {
      sequence += 1;
      timers.set(sequence, { at: time + Math.max(0, ms), run });
      return sequence;
    },
    clearTimer: (handle: unknown): void => {
      timers.delete(handle as number);
    },
    requestFrame: (run: () => void): unknown => {
      sequence += 1;
      frames.set(sequence, run);
      return sequence;
    },
    cancelFrame: (handle: unknown): void => {
      frames.delete(handle as number);
    },
    /** Runs every frame callback now, one frame of `ms` later. */
    frame(ms = 16): void {
      time += ms;
      const batch = [...frames.entries()];
      frames.clear();
      for (const [, run] of batch) run();
    },
    /** Moves the clock forward running due timers in order. */
    async advance(ms: number): Promise<void> {
      const target = time + ms;
      for (;;) {
        let next: [number, { at: number; run: () => void }] | undefined;
        for (const entry of timers) {
          if (entry[1].at <= target && (!next || entry[1].at < next[1].at)) {
            next = entry;
          }
        }
        if (!next) break;
        timers.delete(next[0]);
        time = Math.max(time, next[1].at);
        next[1].run();
        await settle();
      }
      time = target;
      await settle();
    },
  };
  return clock;
}

/** Lets pending promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

/** Event target that remembers its listeners. */
export function createFakeTarget() {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  return {
    listeners,
    addEventListener(type: string, listener: (event: Event) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: (event: Event) => void) {
      listeners.get(type)?.delete(listener);
    },
    dispatch(type: string, event: object = {}) {
      for (const listener of Array.from(listeners.get(type) ?? [])) {
        listener({ type, ...event } as Event);
      }
    },
    get count(): number {
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
}

/** A `PerformanceObserver` class that lets the test emit entries by type. */
export function createFakeObserver(supported?: readonly string[]) {
  const live = new Map<string, Array<(entries: PerfEntry[]) => void>>();
  const inits: Array<{ type: string; init: Record<string, unknown> }> = [];
  let disconnected = 0;
  class FakeObserver {
    static supportedEntryTypes = supported;
    private callback: (list: { getEntries: () => PerfEntry[] }) => void;
    private type = "";
    constructor(callback: (list: { getEntries: () => PerfEntry[] }) => void) {
      this.callback = callback;
    }
    observe(init: object) {
      const record = init as Record<string, unknown>;
      this.type = String(record["type"]);
      inits.push({ type: this.type, init: record });
      const list = live.get(this.type) ?? [];
      list.push((entries) => this.callback({ getEntries: () => entries }));
      live.set(this.type, list);
    }
    disconnect() {
      disconnected += 1;
      live.delete(this.type);
    }
  }
  return {
    Observer: FakeObserver as unknown as DeviceEnv["Observer"],
    inits,
    emit(type: string, entries: PerfEntry[]) {
      for (const callback of live.get(type) ?? []) callback(entries);
    },
    get active(): number {
      return live.size;
    },
    get disconnected(): number {
      return disconnected;
    },
  };
}

/** A `PressureObserver` class the test drives: `emit` delivers records, `refuse` makes `observe` fail like a blocked Permissions-Policy. */
export function createFakePressureObserver(
  options: { refuse?: "reject" | "throw"; knownSources?: string[] } = {},
) {
  const state = {
    constructed: 0,
    observed: [] as Array<{ source: string; sampleInterval?: number }>,
    unobserved: 0,
    disconnected: 0,
  };
  let callback: ((records: PressureRecordLike[]) => void) | undefined;
  class FakePressureObserver {
    static knownSources = options.knownSources;
    constructor(cb: (records: PressureRecordLike[]) => void) {
      state.constructed += 1;
      callback = cb;
    }
    observe(source: "cpu", init?: { sampleInterval?: number }) {
      state.observed.push({
        source,
        ...(init?.sampleInterval === undefined ? {} : { sampleInterval: init.sampleInterval }),
      });
      if (options.refuse === "throw") throw new Error("NotAllowedError");
      if (options.refuse === "reject") {
        return Promise.reject(new Error("NotAllowedError"));
      }
      return Promise.resolve();
    }
    unobserve() {
      state.unobserved += 1;
    }
    disconnect() {
      state.disconnected += 1;
    }
  }
  return {
    Ctor: FakePressureObserver as unknown as PressureObserverCtor,
    state,
    emit(stateName: string, time?: number) {
      callback?.([
        {
          source: "cpu",
          state: stateName,
          ...(time === undefined ? {} : { time }),
        },
      ]);
    },
  };
}

/** A `ReportingObserver` class the test drives with `emit`; it remembers the options it was given. */
export function createFakeReportingObserver() {
  const state = {
    constructed: [] as Array<{ types: string[]; buffered: boolean }>,
    observed: 0,
    disconnected: 0,
  };
  let callback: ((reports: ReportLike[]) => void) | undefined;
  class FakeReportingObserver {
    constructor(cb: (reports: ReportLike[]) => void, init: { types: string[]; buffered: boolean }) {
      state.constructed.push(init);
      callback = cb;
    }
    observe() {
      state.observed += 1;
    }
    disconnect() {
      state.disconnected += 1;
    }
  }
  return {
    Ctor: FakeReportingObserver as unknown as ReportingObserverCtor,
    state,
    emit(reports: ReportLike[]) {
      callback?.(reports);
    },
  };
}

/** A fake worker whose answer the test chooses. */
export function createFakeWorker(timings: number[] | "never" | "throw") {
  const state = {
    created: 0,
    terminated: 0,
    revoked: 0,
    sources: [] as string[],
  };
  const create: DeviceEnv["createWorker"] = (source) => {
    state.created += 1;
    state.sources.push(source);
    if (timings === "throw") throw new Error("blocked by policy");
    const worker: WorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage() {
        if (timings !== "never") {
          queueMicrotask(() => worker.onmessage?.({ data: { timings } }));
        }
      },
      terminate() {
        state.terminated += 1;
      },
    };
    return {
      worker,
      revoke() {
        state.revoked += 1;
      },
    };
  };
  return { state, create };
}

/** A fake environment with everything the collector may read, ready to override per test. */
export function createFakeBrowser(overrides: Partial<DeviceEnv> = {}) {
  const clock = createFakeClock();
  const observers = createFakeObserver();
  const documentTarget = createFakeTarget();
  const windowTarget = createFakeTarget();
  const performanceApi: PerformanceLike & {
    marks: string[];
    cleared: number;
    entries: Record<string, PerfEntry[]>;
  } = {
    now: clock.perfNow,
    marks: [],
    cleared: 0,
    entries: {},
    mark(name: string) {
      performanceApi.marks.push(name);
    },
    measure() {
      return { duration: 7 };
    },
    clearMarks() {
      performanceApi.cleared += 1;
    },
    clearMeasures() {
      performanceApi.cleared += 1;
    },
    getEntriesByType: (type: string) => performanceApi.entries[type] ?? [],
    getEntriesByName: (name: string) => performanceApi.entries[`name:${name}`] ?? [],
    memory: {
      usedJSHeapSize: 100 * 1024 * 1024,
      jsHeapSizeLimit: 2048 * 1024 * 1024,
    },
  };
  const documentApi: DocumentLike & { visibilityState: string } = {
    ...documentTarget,
    visibilityState: "visible",
    readyState: "complete",
    wasDiscarded: false,
    documentElement: null,
  };
  const windowApi: WindowLike = {
    ...windowTarget,
    innerWidth: 1366,
    innerHeight: 650,
    outerWidth: 1366,
    devicePixelRatio: 1,
    screen: { width: 1920, height: 1080, colorDepth: 24 },
    matchMedia: () => ({ matches: false }),
    location: {
      href: "https://app.example.com/x",
      origin: "https://app.example.com",
    },
  };
  const idle: Array<() => void> = [];
  const env: DeviceEnv = {
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    perfNow: clock.perfNow,
    performance: performanceApi,
    Observer: observers.Observer,
    PressureObserver: undefined,
    ReportingObserver: undefined,
    navigator: {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/141.0.0.0 Safari/537.36",
      language: "pt-BR",
      hardwareConcurrency: 8,
      deviceMemory: 8,
      onLine: true,
    },
    document: documentApi,
    window: windowApi,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
    requestIdle: (run) => {
      idle.push(run);
      return clock.setTimer(() => run(), 0);
    },
    cancelIdle: clock.clearTimer,
    createWorker: undefined,
    createWebgl: undefined,
    fetch: undefined,
    ...overrides,
  };
  return {
    env,
    clock,
    observers,
    performanceApi,
    documentTarget,
    windowTarget,
    documentApi,
    windowApi,
  };
}

/** Lines the audit received. */
export function createSink() {
  const lines: Array<{ kind: AuditKind; text: string }> = [];
  return {
    lines,
    record: (kind: AuditKind, text: string) => {
      lines.push({ kind, text });
    },
    of: (kind: AuditKind) => lines.filter((line) => line.kind === kind).map((line) => line.text),
  };
}
