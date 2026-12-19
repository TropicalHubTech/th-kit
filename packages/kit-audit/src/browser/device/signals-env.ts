/**
 * Signals about the environment around the page: connection, battery and
 * power saver, tab state, DOM size and script errors. Event driven or
 * sampled rarely; every callback is cheap and charged to `self_ms`.
 */
import { finite, isHidden, listen, whenIdle, type ElementLike } from "./env.ts";
import { POWER_SAVER_LATE_MS } from "./page-state.ts";
import type { GroupInstaller } from "./types.ts";

/** Connection estimate (type, RTT, downlink, data saver) and online or offline changes. */
export const installNetwork: GroupInstaller = (ctx) => {
  const { env, aggregator, guard } = ctx;
  const connection = env.navigator?.connection;
  const removers: Array<() => void> = [];
  const changed = (): void => guard(() => aggregator.addNetworkChange());
  if (connection?.addEventListener) {
    connection.addEventListener("change", changed);
    removers.push(() => connection.removeEventListener?.("change", changed));
  }
  removers.push(listen(env.window, "online", changed));
  removers.push(listen(env.window, "offline", changed));
  return {
    stop: () => removers.forEach((remove) => remove()),
    beforeClose() {
      const rtt = finite(connection?.rtt);
      const down = finite(connection?.downlink);
      const online = env.navigator?.onLine;
      aggregator.setSnapshot({
        ...(connection?.effectiveType ? { net: connection.effectiveType } : {}),
        ...(rtt === undefined ? {} : { rtt_ms: Math.round(rtt) }),
        ...(down === undefined ? {} : { down_mbps: down }),
        ...(typeof connection?.saveData === "boolean" ? { save: connection.saveData } : {}),
        ...(typeof online === "boolean" ? { online } : {}),
      });
    },
  };
};

/** Battery level and charging (Battery API) and a suspicion of power saver from systematically late timers. */
export const installEnergy: GroupInstaller = (ctx) => {
  const release = ctx.drift.acquire();
  return {
    stop: release,
    beforeClose() {
      const { levelPct, charging } = ctx.page.battery();
      const late = ctx.drift.visibleMedianMs();
      ctx.aggregator.setSnapshot({
        ...(levelPct === undefined ? {} : { batt_pct: levelPct }),
        ...(charging === undefined ? {} : { chg: charging }),
        ...(late === undefined ? {} : { psaveSus: late >= POWER_SAVER_LATE_MS }),
      });
    },
  };
};

/** Visible and hidden seconds, times in the background, freezes (Page Lifecycle) and suspected timer throttling while hidden. */
export const installTabState: GroupInstaller = (ctx) => {
  const { env, aggregator } = ctx;
  const release = ctx.drift.acquire();
  let freezes = 0;
  const stopFreeze = listen(env.document, "freeze", () => {
    freezes += 1;
  });
  return {
    stop() {
      release();
      stopFreeze();
    },
    beforeClose() {
      const tab = ctx.tabWindow();
      const throttled = ctx.drift.hiddenMedianMs();
      aggregator.setSnapshot({
        vis_s: tab.visibleSecs,
        hid_s: tab.hiddenSecs,
        ...(tab.backgrounded > 0 ? { bg_n: tab.backgrounded } : {}),
        ...(freezes > 0 ? { frz_n: freezes } : {}),
        ...(throttled === undefined ? {} : { thrSus: throttled >= POWER_SAVER_LATE_MS }),
      });
      freezes = 0;
    },
  };
};

const MAX_NODES = 50_000;
const SLICE_MS = 1.5;

/** Script errors, unhandled rejections and resource failures per minute: the counts come from the audit's own taps, not from new listeners. */
export const installErrors: GroupInstaller = (ctx) => {
  const { aggregator, hooks } = ctx;
  hooks.onError = (kind) => aggregator.addError(kind);
  return {
    stop() {
      delete hooks.onError;
    },
  };
};

type Walk = {
  node: ElementLike | null;
  depth: number;
  maxDepth: number;
  count: number;
};

/** DOM size and depth, walked in slices of about 1.5 ms while idle (rarely), plus the grid's row count from the host's provider. */
export const installDom: GroupInstaller = (ctx) => {
  const { env, aggregator, guard, options } = ctx;
  const root = env.document?.documentElement ?? null;
  let stopped = false;
  let timer: unknown;
  let cancelIdle: (() => void) | undefined;
  let nodes: number | undefined;
  let depth: number | undefined;

  function advance(walk: Walk): void {
    const node = walk.node;
    if (!node) return;
    if (node.firstElementChild) {
      walk.node = node.firstElementChild;
      walk.depth += 1;
      walk.maxDepth = Math.max(walk.maxDepth, walk.depth);
      return;
    }
    let current: ElementLike | null = node;
    while (current && current !== root && !current.nextElementSibling) {
      current = current.parentElement ?? null;
      walk.depth -= 1;
    }
    walk.node = current && current !== root ? (current.nextElementSibling ?? null) : null;
  }

  function slice(walk: Walk): void {
    cancelIdle = whenIdle(env, () => {
      if (stopped) return;
      const deadline = env.perfNow() + SLICE_MS;
      guard(() => {
        while (walk.node && walk.count < MAX_NODES) {
          walk.count += 1;
          advance(walk);
          if ((walk.count & 63) === 0 && env.perfNow() >= deadline) break;
        }
      });
      if (walk.node && walk.count < MAX_NODES) return slice(walk);
      nodes = walk.count;
      depth = walk.maxDepth;
      schedule();
    });
  }
  function schedule(): void {
    if (stopped) return;
    timer = env.setTimer(
      () => {
        if (isHidden(env) || ctx.isPaused() || ctx.isOverBudget() || !root) {
          return schedule();
        }
        slice({ node: root, depth: 1, maxDepth: 1, count: 0 });
      },
      (options.sampleIntervalSecs ?? (ctx.isFull() ? 20 : 60)) * 1000,
    );
  }
  if (root) {
    // First reading soon after the start, then rarely.
    timer = env.setTimer(() => slice({ node: root, depth: 1, maxDepth: 1, count: 0 }), 5_000);
  }

  return {
    stop() {
      stopped = true;
      env.clearTimer(timer);
      cancelIdle?.();
    },
    beforeClose() {
      let clean: number | undefined;
      try {
        clean = finite(options.gridRows?.());
      } catch {
        // The host's provider failing only costs the field.
      }
      aggregator.setSnapshot({
        ...(nodes === undefined ? {} : { dom_n: nodes }),
        ...(depth === undefined ? {} : { domDepth: depth }),
        ...(clean === undefined || clean < 0 ? {} : { gridRows: Math.round(clean) }),
      });
    },
  };
};
