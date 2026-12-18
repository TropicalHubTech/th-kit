import type { CaseReport, Split, SplitSummary, Summary } from "./types.ts";
import { addUsage, NO_USAGE } from "./types.ts";

/** The 95% Wilson score interval of `passes` out of `total`: honest with few cases, unlike the plain normal one. */
export function wilsonInterval(passes: number, total: number): [number, number] | null {
  if (total === 0) return null;
  const z = 1.96;
  const share = passes / total;
  const denominator = 1 + (z * z) / total;
  const center = (share + (z * z) / (2 * total)) / denominator;
  const margin =
    (z * Math.sqrt((share * (1 - share)) / total + (z * z) / (4 * total * total))) / denominator;
  return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

export function summarizeSplit(reports: readonly CaseReport[], split: Split): SplitSummary {
  const own = reports.filter((report) => report.split === split);
  const scored = own.filter((report) => report.verdict !== "infra");
  const passes = scored.filter((report) => report.verdict === "pass").length;
  const usage = own.reduce((total, report) => addUsage(total, report.usage), NO_USAGE);
  return {
    split,
    cases: new Set(own.map((report) => report.caseId)).size,
    runs: own.length,
    scored: scored.length,
    passes,
    score: scored.length === 0 ? null : passes / scored.length,
    interval: wilsonInterval(passes, scored.length),
    unclear: scored.filter((report) => report.verdict === "unclear").length,
    infraErrors: own.length - scored.length,
    usage,
    costPerRunUsdMicros: own.length === 0 ? 0 : Math.round(usage.costUsdMicros / own.length),
  };
}

export const summarize = (reports: readonly CaseReport[]): Summary => ({
  train: summarizeSplit(reports, "train"),
  heldOut: summarizeSplit(reports, "held_out"),
});

/** How far the scores of repeated runs of the same candidate spread: the chance a round must beat. */
export function spreadOf(runs: readonly Summary[], split: "train" | "heldOut"): number {
  const scores = runs.map((run) => run[split].score).filter((score) => score !== null);
  return scores.length < 2 ? 0 : Math.max(...scores) - Math.min(...scores);
}
