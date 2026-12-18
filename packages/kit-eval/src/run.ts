import { JudgeIsTestedModelError, ScopeMixError } from "./errors.ts";
import { sameModel } from "./model-id.ts";
import { casesOf } from "./split.ts";
import { summarize } from "./stats.ts";
import {
  NO_USAGE,
  type Candidate,
  type CaseReport,
  type EvalCase,
  type EvalDefinition,
  type ModelChoice,
  type Split,
  type Summary,
} from "./types.ts";

export interface RunOptions {
  /** The values of the surfaces to run with. Default: every surface as it is now. */
  candidate?: Candidate;
  /** Which side to run. Default both. */
  split?: Split | "all";
  /** Runs per case. Default 1. */
  repeats?: number;
  /** Cases in flight at once. Default 4. */
  concurrency?: number;
  signal?: AbortSignal;
  /** Told as each run ends, so a long run can be written as it goes. */
  onReport?: (report: CaseReport) => void;
  now?: () => Date;
}

export interface RunResult {
  reports: CaseReport[];
  summary: Summary;
}

/** The candidate that changes nothing: the eval as it stands. */
export const currentCandidate: Candidate = { values: {} };

/** The model each candidate value would run with, to keep the judge out of it. */
function modelsOf(definition: EvalDefinition, candidate: Candidate): string[] {
  return definition.surfaces.flatMap((surface) => {
    if (surface.kind !== "model_effort") return [];
    const value = (candidate.values[surface.id] ?? surface.current) as ModelChoice;
    return [value.model];
  });
}

/**
 * Repeats the step of the eval for each case with the candidate's values and grades each answer. Nothing is retried: a call that
 * failed is `infra` (the plumbing, not the model) and is counted apart from the score. The judge is never the model under test.
 */
export async function runEval(
  definition: EvalDefinition,
  options: RunOptions = {},
): Promise<RunResult> {
  const candidate = options.candidate ?? currentCandidate;
  const repeats = options.repeats ?? 1;
  const judge = definition.grader.judgeModel;
  if (judge && modelsOf(definition, candidate).some((tested) => sameModel(tested, judge)))
    throw new JudgeIsTestedModelError(judge);
  for (const entry of definition.cases)
    if (entry.scope !== definition.scope)
      throw new ScopeMixError(
        `Case "${entry.id}" belongs to scope "${entry.scope}", not "${definition.scope}": a case never runs in the set of another scope.`,
      );

  const sides: Split[] =
    options.split && options.split !== "all" ? [options.split] : ["train", "held_out"];
  const jobs = sides.flatMap((side) =>
    casesOf(definition.cases, definition.split, side).flatMap((entry) =>
      Array.from({ length: repeats }, (_, repeat) => ({ entry, side, repeat: repeat + 1 })),
    ),
  );
  const now = options.now ?? (() => new Date());
  const reports: CaseReport[] = Array.from({ length: jobs.length });
  let next = 0;
  const worker = async () => {
    for (let index = next++; index < jobs.length; index = next++) {
      const job = jobs[index] as (typeof jobs)[number];
      const report = await runOne(
        definition,
        job.entry,
        job.side,
        job.repeat,
        candidate,
        options.signal,
        now,
      );
      reports[index] = report;
      options.onReport?.(report);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 4) }, worker));
  return { reports, summary: summarize(reports) };
}

async function runOne(
  definition: EvalDefinition,
  entry: EvalCase,
  split: Split,
  repeat: number,
  candidate: Candidate,
  signal: AbortSignal | undefined,
  now: () => Date,
): Promise<CaseReport> {
  const started = performance.now();
  const base = {
    evalKey: definition.key,
    caseId: entry.id,
    scope: entry.scope,
    split,
    repeat,
    candidate,
  };
  const finish = (rest: Partial<CaseReport> & Pick<CaseReport, "verdict">): CaseReport => ({
    ...base,
    usage: NO_USAGE,
    judgeUsage: NO_USAGE,
    durationMs: Math.round(performance.now() - started),
    at: now().toISOString(),
    ...rest,
  });
  let result;
  try {
    result = await definition.step(entry.input, candidate, {
      surfaces: definition.surfaces,
      signal,
    });
  } catch (error) {
    return finish({ verdict: "infra", infra: `step: ${(error as Error).message}` });
  }
  try {
    const grade = await definition.grader.grade({
      case: entry,
      output: result.output,
      model: result.model,
    });
    return finish({
      verdict: grade.verdict,
      grade,
      output: result.output,
      model: result.model,
      usage: result.usage,
      judgeUsage: grade.usage ?? NO_USAGE,
      ...(result.notes ? { notes: result.notes } : {}),
    });
  } catch (error) {
    // The one failure that is a rule and not noise: the judge is the model under test.
    if (error instanceof JudgeIsTestedModelError) throw error;
    return finish({
      verdict: "infra",
      output: result.output,
      model: result.model,
      usage: result.usage,
      infra: `grader: ${(error as Error).message}`,
    });
  }
}
