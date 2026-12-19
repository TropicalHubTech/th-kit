/** Device class A to D from the signals that are present, and the benchmark score. */
import { median, round2 } from "./numbers.ts";
import type { DeviceClassLetter, GpuClass } from "./schema.ts";

/** Time, in ms, the benchmark takes on the reference machine; its score is 100. */
export const BENCH_REFERENCE_MS = 100;

/**
 * Normalized benchmark score: `reference / median(runs) * 100`, so 100 is the
 * reference machine and higher is faster. `undefined` without a positive run.
 *
 * @example
 * computeBenchIndex([200, 210, 190]) // 50
 */
export function computeBenchIndex(
  runsMs: readonly number[],
  referenceMs: number = BENCH_REFERENCE_MS,
): number | undefined {
  const middle = median(runsMs.filter((run) => run > 0));
  return middle === undefined ? undefined : Math.round((referenceMs / middle) * 100);
}

/** Lower bounds of the A, B and C classes for a metric where higher is better; below `c` is D. */
export type ClassCuts = { a: number; b: number; c: number };

/** Limits and weights used by `classifyDevice`. */
export type DeviceClassThresholds = {
  /** Cuts for logical processors. */
  cores: ClassCuts;
  /** Cuts for the memory band in GB. */
  memGb: ClassCuts;
  /** Cuts for the benchmark score. */
  bench: ClassCuts;
  /** Weight of each signal in the average (the benchmark is measured, so it weighs most). */
  weights: { cores: number; memGb: number; bench: number; gpu: number };
};

/** Default limits: 8/4/2 cores, 8/4/2 GB, bench 150/80/40; weights 1/1/3/1. */
export const defaultDeviceClassThresholds: DeviceClassThresholds = {
  cores: { a: 8, b: 4, c: 2 },
  memGb: { a: 8, b: 4, c: 2 },
  bench: { a: 150, b: 80, c: 40 },
  weights: { cores: 1, memGb: 1, bench: 3, gpu: 1 },
};

/** Signals of `classifyDevice`; every one is optional. */
export type DeviceClassInput = {
  cores?: number | undefined;
  memGb?: number | undefined;
  /** `memGb` is at the ceiling the browser reports (8): a lower bound, not the installed RAM. */
  memGbCapped?: boolean | undefined;
  benchIndex?: number | undefined;
  gpuClass?: GpuClass | undefined;
};

/** Share of the memory weight that still counts for the confidence when the value is at the browser's ceiling (it only proves "at least"). */
export const CAPPED_MEMORY_CONFIDENCE_FACTOR = 0.5;

/** Class and how much it can be trusted. */
export type DeviceClassResult = {
  /** `null` when no signal was present. */
  devClass: DeviceClassLetter | null;
  /** Weight of the present signals over the total weight, 0 to 1. */
  confidence: number;
  /** Signals that were used. */
  used: Array<"cores" | "memGb" | "bench" | "gpu">;
};

function tierOf(value: number, cuts: ClassCuts): number {
  return value >= cuts.a ? 0 : value >= cuts.b ? 1 : value >= cuts.c ? 2 : 3;
}

const LETTERS: readonly DeviceClassLetter[] = ["A", "B", "C", "D"];

/**
 * Classifies the device from the signals that exist: each becomes a tier
 * (A 0, B 1, C 2, D 3), the weighted mean is rounded to the nearest tier
 * (`< 0.5` A, `< 1.5` B, `< 2.5` C, else D). Graphics: discrete A, integrated
 * B, software D, unknown ignored. Missing signals are not guessed: they are
 * left out and the confidence says how much of the weight was present. Memory
 * at the browser's ceiling (`memGbCapped`) is read as "at least" that value: it
 * keeps its tier (the ceiling proves nothing beyond it) but counts only half in
 * the confidence, because the real RAM is unknown.
 */
export function classifyDevice(
  input: DeviceClassInput,
  thresholds: Partial<DeviceClassThresholds> = {},
): DeviceClassResult {
  const limits = { ...defaultDeviceClassThresholds, ...thresholds };
  const weights = {
    ...defaultDeviceClassThresholds.weights,
    ...thresholds.weights,
  };
  const parts: Array<{
    name: DeviceClassResult["used"][number];
    tier: number;
  }> = [];
  const finite = (value: number | undefined): value is number =>
    typeof value === "number" && Number.isFinite(value);
  if (finite(input.cores)) {
    parts.push({ name: "cores", tier: tierOf(input.cores, limits.cores) });
  }
  if (finite(input.memGb)) {
    parts.push({ name: "memGb", tier: tierOf(input.memGb, limits.memGb) });
  }
  if (finite(input.benchIndex)) {
    parts.push({ name: "bench", tier: tierOf(input.benchIndex, limits.bench) });
  }
  if (input.gpuClass === "discrete") parts.push({ name: "gpu", tier: 0 });
  else if (input.gpuClass === "integrated") parts.push({ name: "gpu", tier: 1 });
  else if (input.gpuClass === "software") parts.push({ name: "gpu", tier: 3 });
  if (parts.length === 0) return { devClass: null, confidence: 0, used: [] };
  const total = weights.cores + weights.memGb + weights.bench + weights.gpu;
  const present = parts.reduce(
    (sum, part) =>
      sum +
      weights[part.name] *
        (part.name === "memGb" && input.memGbCapped === true ? CAPPED_MEMORY_CONFIDENCE_FACTOR : 1),
    0,
  );
  const meanWeight = parts.reduce((sum, part) => sum + weights[part.name], 0);
  const mean = parts.reduce((sum, part) => sum + weights[part.name] * part.tier, 0) / meanWeight;
  const tier = mean < 0.5 ? 0 : mean < 1.5 ? 1 : mean < 2.5 ? 2 : 3;
  return {
    devClass: LETTERS[tier] as DeviceClassLetter,
    confidence: round2(present / total),
    used: parts.map((part) => part.name),
  };
}
