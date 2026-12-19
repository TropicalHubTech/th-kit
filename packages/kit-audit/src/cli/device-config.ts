/**
 * The optional `device` block of `th-audit.config.json`: limits of the
 * analyses, alert rules and the weights of the fleet score. Every field is
 * optional; what is absent keeps the library default.
 */
import {
  defaultAlertRules,
  defaultBottleneckThresholds,
  defaultDeviceClassThresholds,
  defaultVersionCompareThresholds,
  type AlertRuleOverrides,
  type BottleneckThresholds,
  type DeviceClassThresholds,
  type VersionCompareThresholds,
} from "../core/index.ts";

/** Weights of the fleet score components (any positive scale; they are normalized). */
export type FleetScoreWeights = {
  stalled: number;
  inp: number;
  deviceShare: number;
  deviceClass: number;
  fps: number;
};

/** Default weights, see `docs/device-health.md`. */
export const defaultFleetScoreWeights: FleetScoreWeights = {
  stalled: 35,
  inp: 25,
  deviceShare: 15,
  deviceClass: 15,
  fps: 10,
};

/** Limits that the analyses use. */
export type DeviceThresholds = {
  bottleneck: Partial<BottleneckThresholds>;
  deviceClass: Partial<DeviceClassThresholds>;
  versionCompare: Partial<VersionCompareThresholds>;
  /** Robust z from which a user is "worse than usual". */
  deviationZ?: number;
  /** Heap growth, MB per minute, from which the memory is leaking. */
  leakTrendMbPerMin?: number;
};

/** Resolved `device` settings. */
export type DeviceSettings = {
  thresholds: DeviceThresholds;
  alertRules: AlertRuleOverrides;
  fleetScoreWeights: FleetScoreWeights;
};

export const DEFAULT_LEAK_TREND_MB_PER_MIN = 3;

export function defaultDeviceSettings(): DeviceSettings {
  return {
    thresholds: { bottleneck: {}, deviceClass: {}, versionCompare: {} },
    alertRules: {},
    fleetScoreWeights: { ...defaultFleetScoreWeights },
  };
}

type Failure = { error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Checks a flat object against the keys of a defaults object, by type. */
function checkFlat(
  value: unknown,
  defaults: object,
  path: string,
  options: { positive?: boolean } = {},
): Failure | undefined {
  if (!isRecord(value)) return { error: `"${path}" deve ser um objeto.` };
  for (const [key, field] of Object.entries(value)) {
    const expected = (defaults as Record<string, unknown>)[key];
    if (expected === undefined) {
      return {
        error: `campo desconhecido "${path}.${key}". Aceitos: ${Object.keys(defaults).join(", ")}.`,
      };
    }
    if (typeof expected === "number") {
      const valid =
        typeof field === "number" &&
        Number.isFinite(field) &&
        (options.positive ? field > 0 : field >= 0);
      if (!valid) {
        return {
          error: `"${path}.${key}" deve ser um número ${options.positive ? "maior que zero" : "maior ou igual a zero"}.`,
        };
      }
    } else if (typeof expected === "boolean") {
      if (typeof field !== "boolean") {
        return { error: `"${path}.${key}" deve ser verdadeiro ou falso.` };
      }
    } else if (Array.isArray(expected)) {
      if (!(Array.isArray(field) && field.every((item) => typeof item === "string"))) {
        return { error: `"${path}.${key}" deve ser uma lista de textos.` };
      }
    } else if (isRecord(expected)) {
      const nested = checkFlat(field, expected, `${path}.${key}`, options);
      if (nested) return nested;
    }
  }
  return undefined;
}

/** Validates alert rule overrides (the same shape as `defaultAlertRules`). */
export function parseAlertRules(value: unknown, path: string): AlertRuleOverrides | Failure {
  const failure = checkFlat(value, defaultAlertRules, path);
  return failure ?? (value as AlertRuleOverrides);
}

/** Validates the `device` block; `source` prefixes every message. */
export function parseDeviceSettings(value: unknown, source: string): DeviceSettings | Failure {
  const fail = (message: string): Failure => ({
    error: `${source}: ${message}`,
  });
  if (!isRecord(value)) return fail('"device" deve ser um objeto.');
  const settings = defaultDeviceSettings();
  for (const [key, field] of Object.entries(value)) {
    if (key.startsWith("//")) continue;
    if (key === "thresholds") {
      if (!isRecord(field)) return fail('"device.thresholds" deve ser um objeto.');
      for (const [name, part] of Object.entries(field)) {
        if (name === "deviationZ" || name === "leakTrendMbPerMin") {
          if (!(typeof part === "number" && Number.isFinite(part) && part > 0)) {
            return fail(`"device.thresholds.${name}" deve ser um número maior que zero.`);
          }
          settings.thresholds[name] = part;
          continue;
        }
        const groups = {
          bottleneck: defaultBottleneckThresholds,
          deviceClass: defaultDeviceClassThresholds,
          versionCompare: defaultVersionCompareThresholds,
        } as const;
        if (!(name in groups)) {
          return fail(
            `campo desconhecido "device.thresholds.${name}". Aceitos: bottleneck, deviceClass, versionCompare, deviationZ, leakTrendMbPerMin.`,
          );
        }
        const failure = checkFlat(
          part,
          groups[name as keyof typeof groups],
          `device.thresholds.${name}`,
        );
        if (failure) return fail(failure.error);
        Object.assign(settings.thresholds[name as keyof typeof groups], part);
      }
      continue;
    }
    if (key === "alertRules") {
      const rules = parseAlertRules(field, "device.alertRules");
      if ("error" in rules) return fail(rules.error);
      settings.alertRules = rules;
      continue;
    }
    if (key === "fleetScoreWeights") {
      const failure = checkFlat(field, defaultFleetScoreWeights, "device.fleetScoreWeights");
      if (failure) return fail(failure.error);
      Object.assign(settings.fleetScoreWeights, field);
      if (Object.values(settings.fleetScoreWeights).every((weight) => weight === 0)) {
        return fail('"device.fleetScoreWeights" precisa de ao menos um peso maior que zero.');
      }
      continue;
    }
    return fail(
      `campo desconhecido "device.${key}". Aceitos: thresholds, alertRules, fleetScoreWeights.`,
    );
  }
  return settings;
}
