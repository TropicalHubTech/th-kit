/**
 * Performance signals that come from `PerformanceObserver` and `requestAnimationFrame`:
 * long tasks and long animation frames, interaction latency, frame rate,
 * Core Web Vitals and memory. Each installer returns what stops it; a browser
 * without the API simply gets no installer effect and the field stays absent.
 */
import {
  afterNextPaint,
  finite,
  isHidden,
  listen,
  observeEntries,
  text,
  whenIdle,
  type ElementLike,
  type PerfEntry,
} from "./env.ts";
import type { GroupInstaller, Installed } from "./types.ts";

const noop: Installed = { stop: () => undefined };
const MB = 1024 * 1024;

/** `data-testid`, role or tag of an event target: never its text and never a value. */
export function describeTarget(target: unknown): string {
  const element = target as ElementLike | null | undefined;
  if (!element || typeof element.getAttribute !== "function") return "";
  return (
    text(element.getAttribute("data-testid")) ??
    text(element.getAttribute("role")) ??
    text(element.tagName)?.toLowerCase() ??
    ""
  );
}

/** Name of a script of a long animation frame: its file, `inline` for a script of the page itself (whose `sourceURL` is the page address), or the function name. */
export function scriptName(script: PerfEntry, pageHref: string | undefined): string {
  const url = text(script["sourceURL"]);
  if (url !== undefined) {
    const bare = (value: string): string => value.split("#")[0] ?? "";
    if (pageHref !== undefined && bare(url) === bare(pageHref)) return "inline";
    const path = url.split(/[?#]/)[0] ?? "";
    // Only a script file is named by its address; anything else could be a page of the app.
    return /\.m?js$/i.test(path) ? url : "inline";
  }
  return text(script["sourceFunctionName"]) ?? "";
}

/** Long tasks (`longtask`) and long animation frames (`long-animation-frame`, with the scripts that ran). */
export const installLongTasks: GroupInstaller = (ctx) => {
  const { env, aggregator, guard } = ctx;
  const stops: Array<() => void> = [];
  // A group started in the middle of the session must not replay old entries into the current window.
  const buffered = !ctx.isFull();
  const longTask = observeEntries(
    env,
    "longtask",
    (entries) =>
      guard(() => {
        for (const entry of entries) {
          const duration = finite(entry.duration);
          if (duration !== undefined) aggregator.addLongTask(duration);
        }
      }),
    { buffered },
    ctx.since,
  );
  if (longTask) {
    stops.push(longTask);
    aggregator.observe("longTasks");
  }
  const frames = observeEntries(
    env,
    "long-animation-frame",
    (entries) =>
      guard(() => {
        for (const entry of entries) {
          const duration = finite(entry.duration);
          if (duration === undefined) continue;
          const scripts = Array.isArray(entry["scripts"])
            ? (entry["scripts"] as PerfEntry[]).slice(0, 20).map((script) => ({
                // The URL (cleaned later: no host, no query) or, without one, the function name.
                name: scriptName(script, env.window?.location?.href),
                ms: finite(script.duration) ?? 0,
              }))
            : [];
          aggregator.addLoaf({ durationMs: duration, scripts });
        }
      }),
    { buffered },
    ctx.since,
  );
  if (frames) stops.push(frames);
  return { stop: () => stops.forEach((stop) => stop()) };
};

/** Interaction latency from Event Timing: the worst entry of each interaction, written when the window closes; the target is `data-testid`, role or tag. */
export const installResponsiveness: GroupInstaller = (ctx) => {
  const { env, aggregator, guard, hooks } = ctx;
  const pending = new Map<number, { ms: number; type: string; target: string }>();
  const stop = observeEntries(
    env,
    "event",
    (entries) =>
      guard(() => {
        for (const entry of entries) {
          const id = finite(entry["interactionId"]);
          const ms = finite(entry.duration);
          if (!id || id <= 0 || ms === undefined) continue;
          const known = pending.get(id);
          if (known && known.ms >= ms) continue;
          if (!known && pending.size >= 200) continue;
          pending.set(id, {
            ms,
            type: entry.name ?? "",
            target: describeTarget(entry["target"]),
          });
        }
      }),
    { durationThreshold: 16, buffered: !ctx.isFull() },
    ctx.since,
  );
  // Named actions (`audit.span`): p75 per name, measured up to the next painted frame.
  hooks.onSpan = (label, startedAt) =>
    guard(() => {
      afterNextPaint(env, () =>
        guard(() =>
          aggregator.addSpan({
            name: label,
            ms: Math.max(0, env.now() - startedAt),
          }),
        ),
      );
    });
  return {
    stop() {
      stop?.();
      delete hooks.onSpan;
    },
    beforeClose() {
      for (const item of pending.values()) {
        aggregator.addInteraction({
          durationMs: item.ms,
          type: item.type,
          target: item.target,
        });
      }
      pending.clear();
    },
  };
};

/** Frame rate by short `requestAnimationFrame` bursts (2 s every 10 s; denser while recording in full); paused while the tab is hidden. */
export const installFluidity: GroupInstaller = (ctx) => {
  const { env, aggregator, guard, page } = ctx;
  if (!env.requestFrame) return noop;
  aggregator.observe("frames");
  let stopped = false;
  let timer: unknown;
  let frame: unknown;
  let burst: { startedAt: number; last: number | undefined } | undefined;
  const total = { frames: 0, slow: 0, frozen: 0, ms: 0 };

  const flush = (): void => {
    if (total.frames > 0) {
      aggregator.addFrames({
        frames: total.frames,
        slowFrames: total.slow,
        frozenFrames: total.frozen,
        durationMs: total.ms,
      });
    }
    total.frames = total.slow = total.frozen = total.ms = 0;
  };
  const schedule = (): void => {
    if (stopped) return;
    timer = env.setTimer(begin, ctx.isFull() ? 3_000 : 8_000);
  };
  const end = (): void => {
    if (frame !== undefined) env.cancelFrame?.(frame);
    frame = undefined;
    burst = undefined;
    flush();
    schedule();
  };
  const step = (): void => {
    guard(() => {
      const at = env.perfNow();
      if (!burst) return;
      if (burst.last !== undefined) {
        const delta = at - burst.last;
        // A gap this long is the browser pausing the page, not a slow frame.
        if (delta > 0 && delta <= 5_000) {
          total.frames += 1;
          total.ms += delta;
          if (delta > 50) total.slow += 1;
          if (delta > 200) total.frozen += 1;
        }
      }
      burst.last = at;
      if (at - burst.startedAt >= (ctx.isFull() ? 4_000 : 2_000)) return end();
      frame = env.requestFrame!(step);
    });
  };
  function begin(): void {
    if (stopped) return;
    if (page.isHidden() || ctx.isPaused() || ctx.isOverBudget()) return schedule();
    burst = { startedAt: env.perfNow(), last: undefined };
    frame = env.requestFrame!(step);
  }
  const stopVisibility = listen(env.document, "visibilitychange", () => {
    if (burst && isHidden(env)) end();
  });
  schedule();
  return {
    stop() {
      stopped = true;
      env.clearTimer(timer);
      if (frame !== undefined) env.cancelFrame?.(frame);
      stopVisibility();
    },
    // The partial burst counts for this window; the rest goes to the next.
    beforeClose: flush,
  };
};

type LcpPhases = { name: string; ms: number };

/** The slowest phase of the LCP: server response, resource load delay, resource load time or render delay. */
function slowestLcpPhase(
  ttfb: number,
  lcpTime: number,
  resource: PerfEntry | undefined,
): string | undefined {
  const phases: LcpPhases[] = [];
  if (resource) {
    const start = finite(resource["requestStart"]) || finite(resource.startTime) || ttfb;
    const end = finite(resource["responseEnd"]) ?? start;
    phases.push(
      { name: "ttfb", ms: ttfb },
      { name: "loaddelay", ms: Math.max(0, start - ttfb) },
      { name: "loadtime", ms: Math.max(0, end - start) },
      { name: "render", ms: Math.max(0, lcpTime - end) },
    );
  } else {
    phases.push({ name: "ttfb", ms: ttfb }, { name: "render", ms: Math.max(0, lcpTime - ttfb) });
  }
  return phases.sort((a, b) => b.ms - a.ms)[0]?.name;
}

/** Core Web Vitals without a library: LCP (with element type and slowest phase), CLS (session window, in thousandths), FCP and TTFB. */
export const installVitals: GroupInstaller = (ctx) => {
  const { env, aggregator, guard } = ctx;
  const perf = env.performance;
  const state: {
    lcp?: number;
    lcpEl?: string | undefined;
    lcpPh?: string | undefined;
    fcp?: number;
    ttfb?: number;
    cls: number;
  } = { cls: 0 };
  let shiftSum = 0;
  let shiftFirst = 0;
  let shiftLast = 0;
  let sawShift = false;
  const stops: Array<() => void> = [];

  // The navigation entry is the past of the page: only used when consent held from the start.
  const navigation = ctx.since === 0 ? perf?.getEntriesByType?.("navigation")?.[0] : undefined;
  const responseStart = finite(navigation?.["responseStart"]);
  if (responseStart !== undefined && responseStart > 0) {
    state.ttfb = Math.round(responseStart);
  }

  const lcp = observeEntries(
    env,
    "largest-contentful-paint",
    (entries) =>
      guard(() => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const time =
          finite(entry["renderTime"]) || finite(entry["loadTime"]) || finite(entry.startTime);
        if (time === undefined) return;
        state.lcp = Math.round(time);
        state.lcpEl = text((entry["element"] as ElementLike | null)?.tagName)?.toLowerCase();
        const url = text(entry["url"]);
        const resource = url ? perf?.getEntriesByName?.(url, "resource")?.[0] : undefined;
        state.lcpPh = slowestLcpPhase(state.ttfb ?? 0, time, resource);
      }),
    { buffered: true },
    ctx.since,
  );
  if (lcp) stops.push(lcp);
  const shifts = observeEntries(
    env,
    "layout-shift",
    (entries) =>
      guard(() => {
        for (const entry of entries) {
          if (entry["hadRecentInput"] === true) continue;
          const value = finite(entry["value"]);
          const at = finite(entry.startTime);
          if (value === undefined || at === undefined) continue;
          sawShift = true;
          // Session window: shifts less than 1 s apart, at most 5 s long.
          if (shiftSum > 0 && at - shiftLast < 1_000 && at - shiftFirst < 5_000) {
            shiftSum += value;
          } else {
            shiftSum = value;
            shiftFirst = at;
          }
          shiftLast = at;
          state.cls = Math.max(state.cls, shiftSum);
        }
      }),
    { buffered: true },
    ctx.since,
  );
  if (shifts) stops.push(shifts);
  const paint = observeEntries(
    env,
    "paint",
    (entries) =>
      guard(() => {
        const fcp = entries.find((entry) => entry.name === "first-contentful-paint");
        if (fcp && finite(fcp.startTime) !== undefined) {
          state.fcp = Math.round(fcp.startTime as number);
        }
      }),
    { buffered: true },
    ctx.since,
  );
  if (paint) stops.push(paint);

  return {
    stop: () => stops.forEach((stop) => stop()),
    beforeClose() {
      aggregator.setSnapshot({
        ...(state.lcp === undefined ? {} : { lcp_ms: state.lcp }),
        ...(state.lcpEl === undefined ? {} : { lcpEl: state.lcpEl }),
        ...(state.lcpPh === undefined ? {} : { lcpPh: state.lcpPh }),
        ...(state.fcp === undefined ? {} : { fcp_ms: state.fcp }),
        ...(state.ttfb === undefined ? {} : { ttfb_ms: state.ttfb }),
        ...(sawShift ? { cls_milli: Math.round(state.cls * 1000) } : {}),
      });
    },
  };
};

/** The heap in use (`performance.memory`, Chromium) sampled every 15 s, and the browser's own total (`measureUserAgentSpecificMemory`) only on cross-origin isolated pages. */
export const installMemory: GroupInstaller = (ctx) => {
  const { env, aggregator, guard, options } = ctx;
  const perf = env.performance;
  let stopped = false;
  let timer: unknown;
  let uaTimer: unknown;
  let cancelIdle: (() => void) | undefined;
  let userAgentMemory: { total: number; page: number; other: number } | undefined;

  const sample = (): void => {
    guard(() => {
      const memory = perf?.memory;
      const used = finite(memory?.usedJSHeapSize);
      if (used === undefined) return;
      const limit = finite(memory?.jsHeapSizeLimit);
      aggregator.addMemory({
        at: env.now(),
        usedMb: used / MB,
        ...(limit === undefined ? {} : { limitMb: limit / MB }),
      });
    });
  };
  const schedule = (): void => {
    if (stopped) return;
    const seconds = options.sampleIntervalSecs ?? (ctx.isFull() ? 5 : 15);
    timer = env.setTimer(
      () => {
        if (!isHidden(env) && !ctx.isPaused() && !ctx.isOverBudget()) sample();
        schedule();
      },
      Math.max(1, seconds) * 1000,
    );
  };
  if (typeof perf?.memory?.usedJSHeapSize === "number") schedule();

  const isolated = env.window?.crossOriginIsolated === true;
  const measure = perf?.measureUserAgentSpecificMemory;
  const scheduleUa = (): void => {
    if (stopped) return;
    uaTimer = env.setTimer(
      () => {
        cancelIdle = whenIdle(
          env,
          () => {
            if (stopped || isHidden(env) || ctx.isPaused() || ctx.isOverBudget()) {
              return scheduleUa();
            }
            void readUserAgentMemory().finally(scheduleUa);
          },
          10_000,
        );
      },
      (ctx.isFull() ? 60 : 300) * 1000,
    );
  };
  async function readUserAgentMemory(): Promise<void> {
    try {
      const result = (await measure!.call(perf)) as {
        bytes?: number;
        breakdown?: Array<{
          bytes?: number;
          attribution?: Array<{ url?: string }>;
        }>;
      };
      const origin = env.window?.location?.origin;
      let page = 0;
      let other = 0;
      for (const part of result.breakdown ?? []) {
        const bytes = finite(part.bytes) ?? 0;
        const ownPage = Boolean(
          origin && part.attribution?.some((item) => item.url?.startsWith(origin)),
        );
        if (ownPage) page += bytes;
        else other += bytes;
      }
      const total = finite(result.bytes) ?? page + other;
      userAgentMemory = {
        total: Math.round(total / MB),
        page: Math.round(page / MB),
        other: Math.round(other / MB),
      };
    } catch {
      // Refused or not available right now: the fields stay absent.
    }
  }
  if (isolated && typeof measure === "function") scheduleUa();

  return {
    stop() {
      stopped = true;
      env.clearTimer(timer);
      env.clearTimer(uaTimer);
      cancelIdle?.();
    },
    beforeClose() {
      sample();
      if (userAgentMemory) {
        aggregator.setSnapshot({
          uaMem_mb: userAgentMemory.total,
          uaMemPage_mb: userAgentMemory.page,
          uaMemOther_mb: userAgentMemory.other,
        });
      }
    },
  };
};
