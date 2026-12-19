/**
 * Privacy in code: an allowlist for device signals. Only keys of the schema
 * (and three raw inputs that are reduced) get through, precise values are put
 * into bands, and resource names lose host, query and hash.
 */
import { resolveTextSanitizer } from "../redact.ts";
import { maskOpaqueSegments } from "../request.ts";
import {
  COLLECTION_ALL,
  COLLECTION_GROUP_NAMES,
  DEVICE_FIELDS,
  UNAVAILABLE_GROUP_NAMES,
  cleanToken,
  encodeField,
  safeLabel,
  type DeviceProfile,
  type GpuClass,
} from "./schema.ts";

/** Raw inputs that never leave as they are: the renderer text and the byte counts become family and bands. */
export const RAW_ONLY_DEVICE_KEYS: readonly string[] = ["gpuRenderer", "quotaBytes", "usageBytes"];

/** Result of `sanitizeDeviceSignals`. */
export type SanitizedDeviceSignals = {
  /** Only allowlisted, banded values. */
  profile: DeviceProfile;
  /** Names of keys that are not on the allowlist (cleaned and cut; the values are never kept). */
  rejected: string[];
  /** Allowed keys whose value was unusable and was dropped. */
  invalid: string[];
};

const RAM_BANDS = [0.25, 0.5, 1, 2, 4, 8] as const;
/** `navigator.deviceMemory` never goes above this (a deliberate cap of the browsers). */
const RAM_CAP_GB = 8;
const QUOTA_BANDS: ReadonlyArray<readonly [number, string]> = [
  [1, "1g"],
  [5, "5g"],
  [20, "20g"],
  [100, "100g"],
  [500, "500g"],
];
const USAGE_BANDS: ReadonlyArray<readonly [number, string]> = [
  [10, "10m"],
  [100, "100m"],
  [500, "500m"],
  [1024, "1g"],
  [5120, "5g"],
];
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

/** Highest band not above the value (8 means "8 or more"); the smallest band for tiny values. */
function ramBand(value: number): number {
  let band: number = RAM_BANDS[0];
  for (const candidate of RAM_BANDS) if (value >= candidate) band = candidate;
  return band;
}

function band(value: number, bands: ReadonlyArray<readonly [number, string]>): string {
  for (const [limit, name] of bands) if (value <= limit) return name;
  return "max";
}

/**
 * Reduces a graphics renderer text to a brand family and a class; the exact
 * model is never kept. Software renderers become the `software` class with no
 * family.
 *
 * @example
 * reduceGpuRenderer('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)') // { gpu: 'nvidia', gpuCls: 'discrete' }
 */
export function reduceGpuRenderer(renderer: string): {
  gpu?: string;
  gpuCls: GpuClass;
} {
  const text = renderer.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|basic render/.test(text)) {
    return { gpuCls: "software" };
  }
  if (/nvidia|geforce|quadro|\brtx\b|\bgtx\b/.test(text)) {
    return { gpu: "nvidia", gpuCls: "discrete" };
  }
  if (/\barc\b/.test(text) && /intel/.test(text)) {
    return { gpu: "intel", gpuCls: "discrete" };
  }
  if (/intel|\buhd\b|\biris\b/.test(text)) {
    return { gpu: "intel", gpuCls: "integrated" };
  }
  if (/amd|radeon|\bati\b/.test(text)) {
    return {
      gpu: "amd",
      gpuCls: /\brx\b|\bpro\b|\bvega\b.*\bfrontier\b/.test(text) ? "discrete" : "integrated",
    };
  }
  if (/apple/.test(text)) return { gpu: "apple", gpuCls: "integrated" };
  if (/adreno|qualcomm/.test(text)) {
    return { gpu: "qualcomm", gpuCls: "integrated" };
  }
  if (/mali/.test(text)) return { gpu: "arm", gpuCls: "integrated" };
  if (/powervr|imagination/.test(text)) {
    return { gpu: "imagination", gpuCls: "integrated" };
  }
  return { gpu: "other", gpuCls: "unknown" };
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

function inRange(value: unknown, min: number, max: number): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : undefined;
}

/** Closed lists: a value outside them is dropped, never cleaned and kept. */
const GPU_FAMILIES: readonly string[] = [
  "nvidia",
  "intel",
  "amd",
  "apple",
  "qualcomm",
  "arm",
  "imagination",
  "other",
];
const BROWSERS: readonly string[] = [
  "Chrome",
  "Edge",
  "Firefox",
  "Safari",
  "Opera",
  "Brave",
  "Chromium",
  "Samsung",
  "Vivaldi",
];
const SYSTEMS: readonly string[] = ["Windows", "macOS", "Linux", "Android", "iOS", "ChromeOS"];
const SYSTEM_ALIASES: Readonly<Record<string, string>> = {
  "chrome os": "ChromeOS",
  "chromium os": "ChromeOS",
  "mac os": "macOS",
  macintosh: "macOS",
};
const ARCHITECTURES: readonly string[] = [
  "x86",
  "x64",
  "arm",
  "arm64",
  "mips",
  "ppc",
  "riscv",
  "s390x",
];
/** IANA zone name (`America/Sao_Paulo`, `Etc/GMT+3`, `UTC`). */
const TIME_ZONE = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+){0,2}$/;

function fromList(value: unknown, list: readonly string[]): string | undefined {
  if (typeof value !== "string") return undefined;
  const wanted = value.trim().toLowerCase();
  const alias = SYSTEM_ALIASES[wanted];
  if (alias) return alias;
  return list.find((item) => item.toLowerCase() === wanted);
}

const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;

/**
 * Keeps only what the schema allows and reduces what could identify:
 * memory in bands, storage in bands, screen and viewport to multiples of 10,
 * zoom to multiples of 5, GPU to a family (the renderer text and byte counts
 * are accepted as raw input and never copied), the browser version to its
 * major number. Keys outside the allowlist are reported by name and their
 * values dropped. Never throws.
 *
 * @example
 * sanitizeDeviceSignals({ cpu: 8, scrW: 1923, hostname: 'pc-42' }).rejected // ['hostname']
 */
export function sanitizeDeviceSignals(raw: unknown): SanitizedDeviceSignals {
  const result: SanitizedDeviceSignals = {
    profile: {},
    rejected: [],
    invalid: [],
  };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return result;
  }
  const input = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const keep = (key: string, value: unknown): void => {
    if (value === undefined) result.invalid.push(key);
    else out[key] = value;
  };
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(DEVICE_FIELDS, key) && !RAW_ONLY_DEVICE_KEYS.includes(key)) {
      result.rejected.push(cleanToken(key, 24) || "_");
    }
  }
  const value = (key: string): unknown => (Object.hasOwn(input, key) ? input[key] : undefined);
  const has = (key: string): boolean => value(key) !== undefined;

  if (has("cpu")) {
    const cpu = inRange(value("cpu"), 1, 128);
    keep("cpu", cpu === undefined ? undefined : Math.round(cpu));
  }
  if (has("ram_gb")) {
    const ram = inRange(value("ram_gb"), 0.01, 4096);
    keep("ram_gb", ram === undefined ? undefined : ramBand(ram));
    // Browsers report at most 8: a value at the ceiling is a lower bound, never the installed RAM.
    if (ram !== undefined && ramBand(ram) >= RAM_CAP_GB) out["ramCap"] = true;
  }
  for (const key of ["scrW", "scrH", "vpW", "vpH"] as const) {
    if (!has(key)) continue;
    const size = inRange(value(key), 0, 20_000);
    keep(key, size === undefined ? undefined : roundTo(size, 10));
  }
  if (has("dpr")) {
    const dpr = inRange(value("dpr"), 0.5, 10);
    keep("dpr", dpr === undefined ? undefined : Math.round(dpr * 10) / 10);
    if (dpr !== undefined && dpr >= 2) out["dprHigh"] = true;
  }
  if (has("zoom_pct")) {
    const zoom = inRange(value("zoom_pct"), 10, 1000);
    keep("zoom_pct", zoom === undefined ? undefined : roundTo(zoom, 5));
    if (zoom !== undefined && roundTo(zoom, 5) !== 100) out["zoomNot100"] = true;
  }
  for (const key of ["depth", "mon", "bits"] as const) {
    if (!has(key)) continue;
    const number = inRange(value(key), 1, key === "mon" ? 16 : 64);
    keep(key, number === undefined ? undefined : Math.round(number));
  }
  if (has("bits")) {
    const bits = out["bits"];
    if (bits !== 32 && bits !== 64) {
      delete out["bits"];
      if (!result.invalid.includes("bits")) result.invalid.push("bits");
    }
  }
  if (has("brv")) {
    const major = /^\d{1,3}/.exec(String(value("brv")));
    keep("brv", major?.[0]);
  }
  if (has("lang")) {
    const lang = String(value("lang"));
    keep("lang", LANGUAGE.test(lang) ? lang : undefined);
  }
  if (has("br")) keep("br", fromList(value("br"), BROWSERS));
  if (has("os")) keep("os", fromList(value("os"), SYSTEMS));
  if (has("arch")) keep("arch", fromList(value("arch"), ARCHITECTURES));
  if (has("tz")) {
    const zone = typeof value("tz") === "string" ? (value("tz") as string) : "";
    keep("tz", TIME_ZONE.test(zone) ? zone : undefined);
  }
  for (const key of ["mob", "hwAccel", "rm", "saveData", "psave", "discarded"] as const) {
    if (has(key)) keep(key, typeof value(key) === "boolean" ? value(key) : undefined);
  }
  for (const key of ["forcedColors", "contrastMore", "reducedTransparency"] as const) {
    if (value(key) === true) out[key] = true;
  }
  if (has("scheme")) {
    const scheme = value("scheme");
    keep("scheme", scheme === "light" || scheme === "dark" ? scheme : undefined);
  }
  if (has("devClass")) {
    const letter = value("devClass");
    keep(
      "devClass",
      letter === "A" || letter === "B" || letter === "C" || letter === "D" ? letter : undefined,
    );
  }
  if (has("rec")) {
    const mode = value("rec");
    keep("rec", mode === "full" || mode === "base" ? mode : undefined);
  }
  if (has("na") && Array.isArray(value("na"))) {
    const names = (value("na") as unknown[])
      .filter(
        (item): item is string =>
          typeof item === "string" &&
          (Object.hasOwn(DEVICE_FIELDS, item) || UNAVAILABLE_GROUP_NAMES.includes(item)),
      )
      .slice(0, 12);
    if (names.length > 0) out["na"] = names;
  }

  if (has("consent")) {
    const consent = value("consent");
    keep("consent", consent === "on" || consent === "none" ? consent : undefined);
  }
  if (has("coleta") && Array.isArray(value("coleta"))) {
    const names = (value("coleta") as unknown[]).filter(
      (item): item is string =>
        typeof item === "string" &&
        (item === COLLECTION_ALL || COLLECTION_GROUP_NAMES.includes(item)),
    );
    if (names.length > 0) out["coleta"] = names;
  }

  // GPU: the renderer is reduced; a ready family and class are also checked.
  const renderer = value("gpuRenderer");
  if (typeof renderer === "string" && renderer !== "") {
    const reduced = reduceGpuRenderer(renderer.slice(0, 300));
    if (reduced.gpu !== undefined) out["gpu"] = reduced.gpu;
    out["gpuCls"] = reduced.gpuCls;
  } else {
    if (has("gpu")) {
      const family = String(value("gpu")).toLowerCase();
      keep("gpu", GPU_FAMILIES.includes(family) ? family : undefined);
    }
    if (has("gpuCls")) {
      keep("gpuCls", encodeField(value("gpuCls"), DEVICE_FIELDS.gpuCls));
    }
  }

  // Storage: raw bytes become a band; a ready band is only accepted if it is one of ours.
  const quotaBytes = inRange(value("quotaBytes"), 0, Number.MAX_SAFE_INTEGER);
  if (quotaBytes !== undefined) out["quota"] = band(quotaBytes / GIB, QUOTA_BANDS);
  else if (has("quota")) {
    const ready = String(value("quota"));
    keep(
      "quota",
      [...QUOTA_BANDS.map(([, name]) => name), "max"].includes(ready) ? ready : undefined,
    );
  }
  const usageBytes = inRange(value("usageBytes"), 0, Number.MAX_SAFE_INTEGER);
  if (usageBytes !== undefined) out["usage"] = band(usageBytes / MIB, USAGE_BANDS);
  else if (has("usage")) {
    const ready = String(value("usage"));
    keep(
      "usage",
      [...USAGE_BANDS.map(([, name]) => name), "max"].includes(ready) ? ready : undefined,
    );
  }

  // Order and shape come from the schema: nothing else can leave.
  for (const key of Object.keys(DEVICE_FIELDS)) {
    if (Object.hasOwn(out, key)) {
      (result.profile as Record<string, unknown>)[key] = out[key];
    }
  }
  return result;
}

/** Options of `sanitizeResourceName`. */
export type ResourceNameOptions = {
  /** Longest result in characters. Default: 40. */
  maxChars?: number;
  /** Keep only the file name (last path segment). Default: `false`. */
  fileOnly?: boolean;
};

const SCHEME_AND_HOST = /^(?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/[^/?#]*/;

/** A directory name that is just a short lowercase word (`assets`, `static`, `v2`): the only kind of path segment that is kept. */
const PLAIN_SEGMENT = /^(?:_?[a-z]{1,16}|v\d{1,2})$/;
/** A script or style file name: letters, digits and `._-` only, no document-number sized run of digits. */
const ASSET_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,38}\.(?:m?js|css)$/;
const MASKED_SEGMENT = ":x";

function maskSegments(path: string): string {
  const parts = path.split("/");
  const last = parts.length - 1;
  return parts
    .map((segment, index) => {
      if (segment === "" || segment.startsWith(":")) return segment;
      if (index === last && ASSET_FILE.test(segment) && !/\d{6}/.test(segment)) {
        return segment;
      }
      return PLAIN_SEGMENT.test(segment) ? segment : MASKED_SEGMENT;
    })
    .join("/");
}

/**
 * Turns a script or resource URL into a safe name: no scheme, user, host,
 * query or hash. The text redactor runs first (an e-mail is gone before any
 * character is replaced); then every directory that is not a short plain word
 * (anything with a digit, an `@`, a hyphen or underscore, or longer than 16
 * characters) becomes `:x`, and the file name is kept only when it is a
 * script or style file. With `fileOnly` the rules of `sanitizeScriptName` apply instead. Only `A-Z a-z 0-9 . _ ~ / + -` is written, cut at
 * `maxChars` (keeping the end, marked with `~`). Empty for anything unusable.
 *
 * @example
 * sanitizeResourceName('https://cdn.example.com/app/main.js?token=abc#x') // '/app/main.js'
 * sanitizeResourceName('/api/customers/12345678909/orders') // '/api/customers/_x/orders'
 */
export function sanitizeResourceName(value: unknown, options: ResourceNameOptions = {}): string {
  if (typeof value !== "string") return "";
  const maxChars = options.maxChars ?? 40;
  if (options.fileOnly) return sanitizeScriptName(value, maxChars);
  let path = value.trim().replace(SCHEME_AND_HOST, "");
  const cut = path.search(/[?#]/);
  if (cut >= 0) path = path.slice(0, cut);
  path = maskSegments(maskOpaqueSegments(resolveTextSanitizer(undefined)!(path)));
  const clean = path
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^A-Za-z0-9._~/+:-]+/g, "_")
    .replace(/:/g, "_");
  if (clean.length <= maxChars) return clean;
  return `~${clean.slice(clean.length - (maxChars - 1))}`;
}

/** Written in place of a build hash (`index-[hash].js`): the same script groups across releases. */
export const SCRIPT_HASH_PLACEHOLDER = "[hash]";
/** Written in place of a UUID or a long run of digits. */
export const SCRIPT_ID_PLACEHOLDER = "[id]";

const SCRIPT_EXTENSION = /\.(?:m?js|cjs|css)$/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const NAME_PART = /([._-])/;
const LONG_DIGITS = /^\d{5,}$/;
const HEX_PART = /^[0-9a-f]{8,}$/i;
/** A realistic hash mix: 8+ characters with at least 3 digits and 3 letters (`bootstrap5`, `vue3` and `es2020` are names, not hashes). */
const LETTER_AND_DIGIT_PART = /^(?=(?:[^\d]*\d){3})(?=(?:[^A-Za-z]*[A-Za-z]){3})[A-Za-z0-9]{8,}$/;
/** A long opaque token with any digit (a JWT header such as `eyJhbGciOiJIUzI1NiJ9`): never a readable name. */
const LONG_OPAQUE_PART = /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9]{16,}$/;
/** From this many digits in a whole name it could be a document or card number written with separators. */
const MAX_NAME_DIGITS = 8;
/** The 8 letters a bundler writes as a hash (`DiwrgTda`): mixed case, and not a plain capitalized word. */
const MIXED_CASE_HASH = /^(?=.*[a-z])(?=.*[A-Z])(?![A-Z][a-z]+$)[A-Za-z]{8}$/;

function normalizeScriptPart(part: string, index: number): string {
  if (LONG_DIGITS.test(part)) return SCRIPT_ID_PLACEHOLDER;
  if (HEX_PART.test(part) || LETTER_AND_DIGIT_PART.test(part) || LONG_OPAQUE_PART.test(part)) {
    return SCRIPT_HASH_PLACEHOLDER;
  }
  // A letters-only hash is only believed after a separator, never as the first word of a name.
  if (index > 0 && MIXED_CASE_HASH.test(part)) return SCRIPT_HASH_PLACEHOLDER;
  return part;
}

function normalizeScriptName(stem: string): string {
  return stem
    .split(NAME_PART)
    .map((part, index) => normalizeScriptPart(part, index))
    .join("");
}

/** Counts the digits of the whole name, placeholders aside: `111-222-333-44.js` is a CPF split by hyphens. */
function hasTooManyDigits(name: string): boolean {
  return (name.match(/\d/g) ?? []).length >= MAX_NAME_DIGITS + 1;
}

/**
 * Turns a script URL or path into a name that tells which file weighs: only
 * the last segment (no scheme, host, directory, query or hash), the extension
 * kept, build hashes written as `[hash]` and UUIDs or long digit runs as `[id]`
 * so releases group (`index-a1b2c3d4.js` becomes `index-[hash].js`). Only
 * `A-Z a-z 0-9 . _ - [ ]` is written, cut at `maxChars` keeping the end
 * (marked with `~`). Empty for anything that could be data about a person (an
 * e-mail, a CPF or any text the redactor changes), anything that is not a
 * script or style file and any other unsafe character. A bare word with no
 * dot (a function name) is kept when it passes `safeLabel`.
 *
 * @example
 * sanitizeScriptName('https://cdn.example.com/assets/index-a1b2c3d4.js?v=1') // 'index-[hash].js'
 * sanitizeScriptName('/static/js/main.8f3a1c2d.chunk.js') // 'main.[hash].chunk.js'
 * sanitizeScriptName('/files/someone@acme.com.js') // ''
 */
export function sanitizeScriptName(value: unknown, maxChars = 40): string {
  if (typeof value !== "string") return "";
  let path = value.trim().replace(SCHEME_AND_HOST, "");
  const cut = path.search(/[?#]/);
  if (cut >= 0) path = path.slice(0, cut);
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (base === "" || base.includes("@")) return "";
  if (resolveTextSanitizer(undefined)!(base) !== base) return "";
  const bare = safeLabel(base, maxChars);
  if (bare !== "" && bare === base) {
    const label = normalizeScriptName(bare);
    return hasTooManyDigits(label) || /^\[(?:hash|id)\]$/.test(label) ? "" : label;
  }
  if (!SCRIPT_EXTENSION.test(base)) return "";
  const folded = base
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(UUID, SCRIPT_ID_PLACEHOLDER);
  if (!/^[A-Za-z0-9._[\]-]+$/.test(folded)) return "";
  const dot = folded.lastIndexOf(".");
  const clean = `${normalizeScriptName(folded.slice(0, dot))}${folded.slice(dot)}`;
  if (/\d{5}/.test(clean) || hasTooManyDigits(clean)) return "";
  if (clean.length <= maxChars) return clean;
  return `~${clean.slice(clean.length - (maxChars - 1))}`;
}
