import { appendFile, writeFile } from "node:fs/promises";
import { createRedactor, type Redactor } from "@tropicalhub/kit-workflow";
import type { CaseReport, Summary, SplitSummary } from "./types.ts";

/** One JSON line per case run. Everything passes the redactor first: a report is a file that travels. */
export function reportLine(report: CaseReport, redact: Redactor = createRedactor()): string {
  return JSON.stringify(redact(report));
}

export const toJsonl = (reports: readonly CaseReport[], redact?: Redactor): string =>
  reports.map((report) => `${reportLine(report, redact)}\n`).join("");

/** Writes a whole run as JSONL (replacing the file). */
export const writeJsonl = (path: string, reports: readonly CaseReport[], redact?: Redactor) =>
  writeFile(path, toJsonl(reports, redact));

/** Appends one line: pass it as `onReport` to keep a long run on disk as it goes. */
export const appendJsonl = (path: string, report: CaseReport, redact?: Redactor) =>
  appendFile(path, `${reportLine(report, redact)}\n`);

const percent = (value: number | null) => (value === null ? "n/a" : `${(value * 100).toFixed(1)}%`);
const usd = (micros: number) => `US$ ${(micros / 1_000_000).toFixed(4)}`;

function lineOf(label: string, side: SplitSummary): string {
  const interval = side.interval
    ? ` (95%: ${percent(side.interval[0])} to ${percent(side.interval[1])})`
    : "";
  return [
    `${label}: score ${percent(side.score)}${interval}`,
    `${side.cases} cases, ${side.runs} runs`,
    `unclear ${side.unclear}, infra errors ${side.infraErrors}`,
    `tokens ${side.usage.inputTokens} in / ${side.usage.outputTokens} out`,
    `cost ${usd(side.usage.costUsdMicros)} (${usd(side.costPerRunUsdMicros)} per run)`,
  ].join("; ");
}

/** The summary of one run, in plain text. */
export const renderSummary = (summary: Summary): string =>
  [lineOf("train", summary.train), lineOf("held out", summary.heldOut)].join("\n");

/** The summary before and after a change, side by side, for whoever decides to adopt it. */
export function renderComparison(before: Summary, after: Summary): string {
  return ["Before", renderSummary(before), "After", renderSummary(after)].join("\n");
}
