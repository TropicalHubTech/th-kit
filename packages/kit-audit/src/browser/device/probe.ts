/**
 * The A/B probe: a light, fixed call to a path of the host's own API, every N
 * seconds while the page is visible, online and idle. It measures round trip
 * plus server with no effort from the device. No body, no extra credential,
 * short timeout, and it never audits itself: it uses the uncaptured `fetch`
 * and its path is ignored by the captures, so it never becomes an `api` line.
 */
import { pathOf } from "../fetch-capture.ts";
import { whenIdle } from "./env.ts";
import type { DeviceProbeOptions, GroupInstaller, Installed } from "./types.ts";

const DEFAULT_INTERVAL_SECS = 30;
const DEFAULT_TIMEOUT_MS = 4_000;
const MIN_IDLE_MS = 1_000;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Origin of an allow-list entry, or `undefined` when it is not a bare https (or loopback http) origin. */
function allowedOrigin(entry: unknown): string | undefined {
  if (typeof entry !== "string") return undefined;
  try {
    const parsed = new URL(entry);
    const secure =
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname));
    const bare =
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.pathname === "/" &&
      parsed.search === "" &&
      parsed.hash === "";
    return secure && bare ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What the probe may call: a path of the own origin (no host, no `//`, no query), or an absolute URL whose
 * origin is explicitly listed in `allowedOrigins`. Absolute targets must be https (http only on loopback),
 * carry no credentials, and lose query and fragment. Anything else is refused with `undefined`, never thrown.
 */
export function probeTarget(
  url: DeviceProbeOptions["url"],
  allowedOrigins?: readonly string[],
): { href: string; path: string; origin?: string } | undefined {
  let value: unknown;
  try {
    value = typeof url === "function" ? url() : url;
  } catch {
    return undefined;
  }
  if (typeof value !== "string") return undefined;
  if (value.startsWith("/")) {
    if (value.startsWith("//") || value.includes("\\")) return undefined;
    const clean = pathOf(value, "http://localhost");
    return clean.startsWith("/") && !clean.startsWith("//")
      ? { href: clean, path: clean }
      : undefined;
  }
  if (!allowedOrigins?.length) return undefined;
  try {
    const parsed = new URL(value);
    if (parsed.username !== "" || parsed.password !== "") return undefined;
    // `blob:https://...` reports an https origin but is not an https URL.
    const secure =
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname));
    if (!secure) return undefined;
    const origin = allowedOrigin(parsed.origin);
    if (!origin) return undefined;
    const listed = allowedOrigins.some((entry) => allowedOrigin(entry) === origin);
    if (!listed) return undefined;
    return {
      href: `${origin}${parsed.pathname}`,
      path: parsed.pathname,
      origin,
    };
  } catch {
    return undefined;
  }
}

/** Path of the probe, or `undefined` when the value is not a path of the own origin (no host, no `//`, no query). */
export function probePath(url: DeviceProbeOptions["url"]): string | undefined {
  const target = probeTarget(url);
  return target?.path;
}

/** Starts the probe loop; the group stays off without the `probe` option. */
export const installProbe: GroupInstaller = (ctx): Installed => {
  const { env, aggregator, guard, options, page, hooks } = ctx;
  const probe = options.probe;
  if (!probe || !env.fetch) return { stop: () => undefined };
  let stopped = false;
  let timer: unknown;
  let cancelIdle: (() => void) | undefined;
  let running = false;

  hooks.ignoreUrl = (url) => {
    const own = probeTarget(probe.url, probe.allowedOrigins);
    if (!own) return false;
    if (!own.origin) return pathOf(url, "http://localhost") === own.path;
    try {
      const parsed = new URL(url);
      return parsed.origin === own.origin && parsed.pathname === own.path;
    } catch {
      return false;
    }
  };

  const interval = (): number => {
    const seconds = probe.intervalSecs ?? DEFAULT_INTERVAL_SECS;
    return Math.max(5, ctx.isFull() ? Math.min(seconds, 10) : seconds) * 1000;
  };
  const schedule = (): void => {
    if (stopped) return;
    timer = env.setTimer(() => {
      cancelIdle = whenIdle(env, () => void run(), 5_000);
    }, interval());
  };
  async function run(): Promise<void> {
    if (stopped || running) return;
    const target = probeTarget(probe!.url, probe!.allowedOrigins);
    const online = env.navigator?.onLine;
    if (
      !target ||
      page.isHidden() ||
      online === false ||
      ctx.isPaused() ||
      ctx.isOverBudget() ||
      page.idleForMs() < MIN_IDLE_MS
    ) {
      return schedule();
    }
    running = true;
    const Controller = (globalThis as { AbortController?: typeof AbortController }).AbortController;
    const controller = Controller ? new Controller() : undefined;
    const abort = env.setTimer(() => controller?.abort(), probe!.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const startedAt = env.perfNow();
    try {
      const response = await env.fetch!(target.href, {
        method: probe!.method ?? "GET",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        credentials: target.origin ? "omit" : "same-origin",
        redirect: "manual",
        ...(controller ? { signal: controller.signal } : {}),
      });
      const elapsed = env.perfNow() - startedAt;
      // Only the answer's arrival counts; the body is never read.
      void response.body?.cancel?.().catch?.(() => undefined);
      // A server error says nothing about the path; a refusal or a redirect still crossed it.
      // A cross-origin redirect comes back opaque (status 0) and says nothing about the target.
      const crossedOut = target.origin !== undefined && response.status === 0;
      if (response.status < 500 && !crossedOut) guard(() => aggregator.addProbe(elapsed));
    } catch {
      // Timeout or network failure: no sample.
    } finally {
      env.clearTimer(abort);
      running = false;
      schedule();
    }
  }
  schedule();
  return {
    stop() {
      stopped = true;
      env.clearTimer(timer);
      cancelIdle?.();
      delete hooks.ignoreUrl;
    },
  };
};
