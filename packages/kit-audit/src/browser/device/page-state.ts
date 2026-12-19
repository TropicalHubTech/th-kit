/** Small shared services: visibility and activity of the page, battery, and timer lateness. */
import { median } from "../../core/index.ts";
import { finite, isHidden, listen, type BatteryLike, type DeviceEnv } from "./env.ts";
import type { DriftSampler, PageState } from "./types.ts";

/** Tracks visible and hidden time, the last user activity and (when asked) the battery. Passive listeners only. */
export function createPageState(
  env: DeviceEnv,
  options: {
    watchBattery: boolean;
    /** Listen to `visibilitychange` (tab time and background count). */
    watchVisibility?: boolean;
    /** Listen to pointer, key and wheel presses (timestamps only) for `idleForMs`. */
    watchActivity?: boolean;
  },
): PageState {
  const removers: Array<() => void> = [];
  let hidden = isHidden(env);
  let changedAt = env.now();
  let visibleMs = 0;
  let hiddenMs = 0;
  let backgrounded = 0;
  let lastActivity = env.now();
  let level: number | undefined;
  let charging: boolean | undefined;
  let stopped = false;

  const account = (at: number): void => {
    const elapsed = Math.max(0, at - changedAt);
    if (hidden) hiddenMs += elapsed;
    else visibleMs += elapsed;
    changedAt = at;
  };
  if (options.watchVisibility !== false) {
    removers.push(
      listen(env.document, "visibilitychange", () => {
        const at = env.now();
        account(at);
        const nowHidden = isHidden(env);
        if (nowHidden && !hidden) backgrounded += 1;
        hidden = nowHidden;
      }),
    );
  }
  const markActivity = (): void => {
    lastActivity = env.now();
  };
  if (options.watchActivity !== false) {
    for (const type of ["pointerdown", "keydown", "wheel"]) {
      removers.push(
        listen(env.document, type, markActivity, {
          capture: true,
          passive: true,
        }),
      );
    }
  }

  if (options.watchBattery && typeof env.navigator?.getBattery === "function") {
    try {
      void env.navigator
        .getBattery()
        .then((battery: BatteryLike) => {
          if (stopped) return;
          const read = (): void => {
            const value = finite(battery.level);
            level = value === undefined ? undefined : Math.round(value * 100);
            charging = typeof battery.charging === "boolean" ? battery.charging : undefined;
          };
          read();
          for (const type of ["levelchange", "chargingchange"]) {
            battery.addEventListener?.(type, read);
            removers.push(() => battery.removeEventListener?.(type, read));
          }
        })
        .catch(() => undefined);
    } catch {
      // No battery information: the signal is simply absent.
    }
  }

  return {
    // Read live: a page may be hidden before any event reached us.
    isHidden: () => isHidden(env),
    idleForMs: () => Math.max(0, env.now() - lastActivity),
    takeWindow() {
      account(env.now());
      const taken = {
        visibleSecs: Math.round(visibleMs / 1000),
        hiddenSecs: Math.round(hiddenMs / 1000),
        backgrounded,
      };
      visibleMs = 0;
      hiddenMs = 0;
      backgrounded = 0;
      return taken;
    },
    battery: () => ({
      ...(level === undefined ? {} : { levelPct: level }),
      ...(charging === undefined ? {} : { charging }),
    }),
    stop() {
      stopped = true;
      for (const remove of removers.splice(0)) remove();
    },
  };
}

/** Timers this late (median, tab visible) suggest the browser is saving power. */
export const POWER_SAVER_LATE_MS = 400;

const TICK_MS = 2_000;
const KEPT_TICKS = 8;
const MIN_TICKS = 4;

/** Ticks every 2 s (only while somebody holds it) and keeps how late the timer fired. */
export function createDriftSampler(env: DeviceEnv): DriftSampler {
  const visible: number[] = [];
  const hiddenTicks: number[] = [];
  let holders = 0;
  let handle: unknown;
  let lastTickAt = 0;
  let lastTickHidden = false;

  const tick = (): void => {
    const at = env.now();
    const late = Math.max(0, at - lastTickAt - TICK_MS);
    lastTickAt = at;
    const nowHidden = isHidden(env);
    // A tick that spans a visibility change measures the change, not the timer.
    if (nowHidden === lastTickHidden) {
      const list = nowHidden ? hiddenTicks : visible;
      list.push(late);
      if (list.length > KEPT_TICKS) list.shift();
    }
    lastTickHidden = nowHidden;
    handle = env.setTimer(tick, TICK_MS);
  };
  const medianOf = (list: number[]): number | undefined =>
    list.length >= MIN_TICKS ? median(list) : undefined;

  return {
    acquire() {
      holders += 1;
      if (holders === 1) {
        lastTickAt = env.now();
        lastTickHidden = isHidden(env);
        handle = env.setTimer(tick, TICK_MS);
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holders -= 1;
        if (holders === 0) env.clearTimer(handle);
      };
    },
    visibleMedianMs: () => medianOf(visible),
    hiddenMedianMs: () => medianOf(hiddenTicks),
  };
}
