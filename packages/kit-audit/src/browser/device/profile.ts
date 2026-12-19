/**
 * Static profile of the device (the `device` line): what the browser says
 * about the machine, reduced by the core allowlist before anything leaves.
 * Every API is optional; one that is missing becomes an entry of `na`.
 */
import {
  classifyDevice,
  sanitizeDeviceSignals,
  type DeviceProfile,
  type GpuClass,
} from "../../core/index.ts";
import { finite, text, type DeviceEnv, type NavigatorLike } from "./env.ts";

/** Signals the profile tries to read; the ones the browser does not offer are listed in `na`, in this order. */
const TRACKED_KEYS = [
  "cpu",
  "ram_gb",
  "br",
  "brv",
  "os",
  "mob",
  "arch",
  "bits",
  "gpu",
  "gpuCls",
  "hwAccel",
  "quota",
  "usage",
  "mon",
  "zoom_pct",
  "psave",
  "saveData",
  "scheme",
  "rm",
  "tz",
  "lang",
  "depth",
  "dpr",
  "scrW",
  "scrH",
  "vpW",
  "vpH",
  "discarded",
] as const;

const GPU_KEYS: readonly string[] = ["gpu", "gpuCls", "hwAccel"];

/** What the profile needs from the rest of the collector. */
export type ProfileInputs = {
  /** Index of the CPU benchmark, when one ran. */
  benchIndex?: number | undefined;
  /** Whether timers look systematically late (power saver suspected); `undefined` when unknown. */
  powerSaverSuspected?: boolean | undefined;
  /** Recording mode in force. */
  recording: "full" | "base";
  /** Short names of the groups being collected, written as `coleta`. */
  coleta?: string[];
  /** Consent gate state written as `consent`. */
  consent?: "on" | "none";
  /** Names of groups whose browser API was missing or refused (written first in `na`). */
  unavailable?: string[];
  /** Read the GPU family through a throwaway WebGL context (group `gpu`, opt-in). Default: no. */
  gpu?: boolean;
};

/** A page that already draws on this many canvases is left alone: browsers cap live WebGL contexts (about 16). */
const MAX_CANVASES_FOR_GPU_READ = 4;

const BRAND_ORDER = ["Microsoft Edge", "Google Chrome", "Opera", "Brave", "Chromium"];

type BrowserFacts = { br?: string; brv?: string; os?: string; mob?: boolean };

/** Browser family, major version and platform family from the user agent text; the text itself is never kept. */
export function parseUserAgent(userAgent: string | undefined): BrowserFacts {
  if (!userAgent) return {};
  const facts: BrowserFacts = {};
  const candidates: Array<[RegExp, string]> = [
    [/Edg\/(\d+)/, "Edge"],
    [/OPR\/(\d+)/, "Opera"],
    [/Firefox\/(\d+)/, "Firefox"],
    [/Chrome\/(\d+)/, "Chrome"],
    [/Version\/(\d+).*Safari/, "Safari"],
  ];
  for (const [pattern, name] of candidates) {
    const found = pattern.exec(userAgent);
    if (found) {
      facts.br = name;
      facts.brv = found[1]!;
      break;
    }
  }
  const systems: Array<[RegExp, string]> = [
    [/Windows/, "Windows"],
    [/Android/, "Android"],
    [/iPhone|iPad|iPod/, "iOS"],
    [/Mac OS X|Macintosh/, "macOS"],
    [/CrOS/, "ChromeOS"],
    [/Linux/, "Linux"],
  ];
  for (const [pattern, name] of systems) {
    if (pattern.test(userAgent)) {
      facts.os = name;
      break;
    }
  }
  facts.mob = /Mobi|Android|iPhone|iPad/.test(userAgent);
  return facts;
}

function brandOf(nav: NavigatorLike): { br?: string; brv?: string } {
  const brands = nav.userAgentData?.brands;
  if (!Array.isArray(brands)) return {};
  for (const wanted of BRAND_ORDER) {
    const found = brands.find((entry) => entry.brand === wanted);
    if (found) {
      return {
        br: wanted.replace(/^Google /, "").replace(/^Microsoft /, ""),
        brv: String(found.version),
      };
    }
  }
  return {};
}

async function within<T>(env: DeviceEnv, promise: Promise<T>, ms: number): Promise<T | undefined> {
  let handle: unknown;
  const timeout = new Promise<undefined>((resolve) => {
    handle = env.setTimer(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } catch {
    return undefined;
  } finally {
    env.clearTimer(handle);
  }
}

function media(env: DeviceEnv, query: string): boolean | undefined {
  try {
    const result = env.window?.matchMedia?.(query);
    return result ? result.matches : undefined;
  } catch {
    return undefined;
  }
}

/** Zoom estimate from the outer/inner width ratio; only trusted when both widths exist and the ratio is plausible. */
function estimateZoom(win: DeviceEnv["window"]): number | undefined {
  const outer = finite(win?.outerWidth);
  const inner = finite(win?.innerWidth);
  if (!outer || !inner || outer <= 0 || inner <= 0) return undefined;
  const ratio = outer / inner;
  if (ratio < 0.5 || ratio > 5) return undefined;
  return Math.round(ratio * 100);
}

/** Reads the GPU renderer in a throwaway context and releases it; only the raw text is returned (the core reduces it to a family). */
function readGpuRenderer(env: DeviceEnv): string | undefined {
  const canvases = finite(env.document?.getElementsByTagName?.("canvas").length);
  if (canvases !== undefined && canvases > MAX_CANVASES_FOR_GPU_READ) {
    return undefined;
  }
  const created = env.createWebgl?.();
  if (!created) return undefined;
  try {
    const extension = created.gl.getExtension("WEBGL_debug_renderer_info");
    const parameter = extension?.UNMASKED_RENDERER_WEBGL;
    if (parameter === undefined) return undefined;
    return text(created.gl.getParameter(parameter));
  } catch {
    return undefined;
  } finally {
    created.release();
  }
}

/**
 * Reads the profile once. Never throws: a failed read leaves the key out and
 * names it in `na`. The result already went through `sanitizeDeviceSignals`.
 */
export async function collectProfile(
  env: DeviceEnv,
  inputs: ProfileInputs,
): Promise<DeviceProfile> {
  const raw: Record<string, unknown> = {};
  const nav = env.navigator;
  const win = env.window;
  try {
    const fromAgent = nav ? parseUserAgent(nav.userAgent) : {};
    const fromBrands = nav ? brandOf(nav) : {};
    raw["cpu"] = finite(nav?.hardwareConcurrency);
    raw["ram_gb"] = finite(nav?.deviceMemory);
    raw["br"] = fromBrands.br ?? fromAgent.br;
    raw["brv"] = fromBrands.brv ?? fromAgent.brv;
    raw["os"] = text(nav?.userAgentData?.platform) ?? fromAgent.os;
    raw["mob"] =
      typeof nav?.userAgentData?.mobile === "boolean" ? nav.userAgentData.mobile : fromAgent.mob;
    raw["lang"] = text(nav?.language);
    raw["tz"] = text(
      (() => {
        try {
          return Intl.DateTimeFormat().resolvedOptions().timeZone;
        } catch {
          return undefined;
        }
      })(),
    );
    raw["scrW"] = finite(win?.screen?.width);
    raw["scrH"] = finite(win?.screen?.height);
    raw["depth"] = finite(win?.screen?.colorDepth);
    raw["vpW"] = finite(win?.innerWidth);
    raw["vpH"] = finite(win?.innerHeight);
    raw["dpr"] = finite(win?.devicePixelRatio);
    raw["zoom_pct"] = estimateZoom(win);
    raw["saveData"] =
      typeof nav?.connection?.saveData === "boolean" ? nav.connection.saveData : undefined;
    const dark = media(env, "(prefers-color-scheme: dark)");
    raw["scheme"] = dark === undefined ? undefined : dark ? "dark" : "light";
    raw["rm"] = media(env, "(prefers-reduced-motion: reduce)");
    raw["forcedColors"] = media(env, "(forced-colors: active)");
    raw["contrastMore"] = media(env, "(prefers-contrast: more)");
    raw["reducedTransparency"] = media(env, "(prefers-reduced-transparency: reduce)");
    raw["discarded"] =
      typeof env.document?.wasDiscarded === "boolean" ? env.document.wasDiscarded : undefined;
    raw["psave"] = inputs.powerSaverSuspected;
    const renderer = inputs.gpu === true ? readGpuRenderer(env) : undefined;
    if (renderer !== undefined) raw["gpuRenderer"] = renderer;
  } catch {
    // Whatever could not be read stays out and shows up in `na`.
  }

  // High entropy values: only architecture and bitness, never asked for anything else.
  const getHigh = nav?.userAgentData?.getHighEntropyValues;
  if (typeof getHigh === "function") {
    const high = await within(
      env,
      Promise.resolve().then(() => getHigh.call(nav!.userAgentData, ["architecture", "bitness"])),
      1_000,
    );
    if (high) {
      raw["arch"] = text(high["architecture"]);
      const bits = Number(high["bitness"]);
      raw["bits"] = Number.isFinite(bits) ? bits : undefined;
    }
  }

  const estimate = nav?.storage?.estimate;
  if (typeof estimate === "function") {
    const storage = await within(
      env,
      Promise.resolve().then(() => estimate.call(nav!.storage)),
      1_000,
    );
    if (storage) {
      raw["quotaBytes"] = finite(storage.quota);
      raw["usageBytes"] = finite(storage.usage);
    }
  }

  // Monitors: the permission is only read, never requested.
  if (typeof win?.getScreenDetails === "function" && nav?.permissions?.query) {
    const permission = await within(
      env,
      Promise.resolve().then(() => nav.permissions!.query!({ name: "window-management" })),
      500,
    );
    if (permission?.state === "granted") {
      const details = await within(
        env,
        Promise.resolve().then(() => win.getScreenDetails!()),
        1_000,
      );
      const count = details?.screens?.length;
      if (typeof count === "number") raw["mon"] = count;
    }
  }

  const profile: DeviceProfile = sanitizeDeviceSignals(
    Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== undefined)),
  ).profile;
  const gpuClass: GpuClass | undefined = profile.gpuCls;
  if (gpuClass === "software") profile.hwAccel = false;
  else if (gpuClass === "integrated" || gpuClass === "discrete") {
    profile.hwAccel = true;
  }
  const cls = classifyDevice({
    cores: profile.cpu,
    memGb: profile.ram_gb,
    memGbCapped: profile.ramCap,
    benchIndex: inputs.benchIndex,
    gpuClass,
  });
  const extras: DeviceProfile = { rec: inputs.recording };
  if (inputs.coleta) extras.coleta = inputs.coleta;
  if (inputs.consent) extras.consent = inputs.consent;
  if (cls.devClass) extras.devClass = cls.devClass;
  // Without the GPU sub-group these keys were never asked for: they are not "missing".
  const asked = TRACKED_KEYS.filter((key) => inputs.gpu === true || !GPU_KEYS.includes(key));
  const missing = asked.filter((key) => key !== "hwAccel" && profile[key] === undefined);
  if (asked.includes("hwAccel") && profile.hwAccel === undefined) {
    missing.push("hwAccel");
  }
  const notOffered = [...(inputs.unavailable ?? []), ...missing];
  if (notOffered.length > 0) extras.na = notOffered.slice(0, 12);
  // The final object goes through the allowlist again: nothing leaves outside it.
  return sanitizeDeviceSignals({ ...profile, ...extras }).profile;
}
