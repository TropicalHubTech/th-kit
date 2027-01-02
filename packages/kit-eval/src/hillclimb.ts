import {
  defaultPricing,
  pricingFor,
  extractJsonObject,
  type AiProvider,
  type Pricing,
} from "@tropicalhub/kit-ai";
import { sameModel } from "./model-id.ts";
import { BaselineInfraError, NoiseTooHighError, UndeclaredSurfaceError } from "./errors.ts";
import { assertStable, checkJudgeStability, type StabilitySample } from "./graders.ts";
import { runEval, type RunOptions } from "./run.ts";
import { spreadOf, summarize } from "./stats.ts";
import {
  NO_USAGE,
  type Candidate,
  type CaseReport,
  type EvalCase,
  type EvalDefinition,
  type Grade,
  type ModelChoice,
  type Objective,
  type Summary,
  type Surface,
  type SurfaceValue,
  type TextSurface,
  type Usage,
} from "./types.ts";

// The loop that improves one surface of an eval. One change per round, on one declared surface, for one objective. A change is kept
// only when the held-out cases hold or rise; the loop returns it as a proposal and applies nothing, because nothing in this package
// can write to the consumer's instructions, skills, tools or settings. The engine, the loop and the gates are not surfaces.

// ---- what the search may see ----

export interface TrainCaseView {
  case: EvalCase;
  output: unknown;
  grade: Grade | undefined;
  /** `pass`, `fail` or `unclear`. */
  verdict: string;
}

/** How many training cases failed each statement of a checklist, or each expected-to-answered pair of a closed grader. */
export interface FailureCount {
  key: string;
  count: number;
  /** A statement's reasoning from the judge, for the cause (one example). */
  example?: string;
}

/** What the proposer gets: the training cases only. The held-out cases are never in it. */
export interface TrainView {
  cases: TrainCaseView[];
  failures: FailureCount[];
}

export interface ProposerInput {
  surface: Surface;
  current: SurfaceValue;
  objective: Objective;
  round: number;
  /** What was already tried on this surface, accepted or not. */
  tried: SurfaceValue[];
  train: TrainView;
}

/** Suggests the next value of one surface, or null when it has nothing worth trying. One change, at the root of what fails. */
export interface Proposer {
  propose(input: ProposerInput): Promise<{ value: SurfaceValue; usage?: Usage } | null>;
}

// ---- options and results ----

export interface HillclimbOptions extends Pick<RunOptions, "concurrency" | "signal" | "onReport"> {
  /** The id of the declared surface to change. */
  surface: string;
  proposer: Proposer;
  /** Rounds at most. Default 3. */
  rounds?: number;
  /** Runs of the baseline, to measure how far the score moves by chance. At least 2; default 2. */
  noiseRepeats?: number;
  /** The smallest gain worth acting on, as a score share. The baseline noise must be below it. Default 0.1. */
  minImprovement?: number;
  /** Rounds without a kept change before the loop stops. Default 2. */
  patience?: number;
  /** How many outputs the judge is asked about twice before the first round. Default 5. */
  stabilitySamples?: number;
  onRound?: (round: RoundReport) => void;
}

export type RoundStatus = "accepted" | "rejected" | "no_proposal" | "invalid";

export interface RoundReport {
  round: number;
  status: RoundStatus;
  reason: string;
  candidate?: SurfaceValue;
  /** What the round compares against: the baseline, then the last kept change. */
  before: Summary;
  after?: Summary;
  /** Held-out score unchanged while the training score rose: kept, but the held-out set shows no gain. */
  heldOutFlat?: boolean;
  proposerUsage?: Usage;
}

/** A change to one surface the owner may adopt. Nothing applies it: whoever decides does, by the consumer's own flow. */
export interface Proposal {
  surface: string;
  kind: Surface["kind"];
  before: SurfaceValue;
  after: SurfaceValue;
  objective: Objective;
  scores: { before: Summary; after: Summary };
  /** Rounds that were kept. */
  keptRounds: number;
  /** True when the held-out score only held: the training score rose and the held-out one did not. */
  heldOutFlat: boolean;
  /** What the loop paid for the proposer and for the runs. */
  usage: Usage;
}

export interface HillclimbResult {
  surface: string;
  objective: Objective;
  baseline: Summary;
  /** How far the baseline score moved between repeats (the larger of the two splits). */
  noise: number;
  rounds: RoundReport[];
  /** Null when no round was kept. */
  proposal: Proposal | null;
  /** Every case run of the baseline and of each round, in order, for the per-case report. */
  reports: CaseReport[];
}

// ---- checks on a proposed value ----

/** The longest run of `source` that `text` repeats word for word, at least `min` characters long, or null. */
export function pastedText(text: string, sources: readonly string[], min = 60): string | null {
  for (const source of sources) {
    for (let at = 0; at + min <= source.length; at += 1) {
      const piece = source.slice(at, at + min);
      if (piece.trim().length >= min / 2 && text.includes(piece)) return piece;
    }
  }
  return null;
}

const MAX_TEXT = 8000;

function copyOf<T>(value: T): T {
  try {
    return structuredClone(value);
  } catch {
    // A surface carries its `apply` function: the copy keeps the data.
    return JSON.parse(JSON.stringify(value)) as T;
  }
}

/** Every piece of text inside a value, so a verbatim paste is caught whatever the JSON escaping would do to it. */
function textsIn(value: unknown, found: string[] = []): string[] {
  if (typeof value === "string") found.push(value);
  else if (value !== null && typeof value === "object")
    for (const item of Object.values(value)) textsIn(item, found);
  return found;
}

function declaredValue(surface: Surface, value: SurfaceValue): SurfaceValue {
  if (surface.kind !== "model_effort" || !value || typeof value === "string") return value;
  const choice = value as ModelChoice;
  return { model: choice.model, effort: choice.effort } as ModelChoice;
}

function problemWith(
  surface: Surface,
  value: SurfaceValue,
  current: SurfaceValue,
  judge: string | undefined,
  pasted: readonly string[],
): string | null {
  if (surface.kind === "model_effort") {
    const choice = value as ModelChoice;
    if (typeof value === "string" || !value || !choice.model)
      return "A model and effort pair was expected.";
    if (
      !surface.options.some(
        (option) => option.model === choice.model && option.effort === choice.effort,
      )
    )
      return `"${choice.model}" with this effort is not one of the declared options.`;
    if (judge && sameModel(choice.model, judge))
      return "The judge model cannot be the model under test.";
    return JSON.stringify(value) === JSON.stringify(current) ? "No change." : null;
  }
  if (typeof value !== "string" || value.trim() === "") return "A text was expected.";
  if (value === current) return "No change.";
  if (value.length > ((surface as TextSurface).maxChars ?? MAX_TEXT))
    return "The text is longer than the surface allows.";
  // The text of a failure is for finding the cause: it is never pasted into the instruction.
  const copied = pastedText(value.replace((current as string) ?? "", ""), pasted);
  return copied
    ? `The text repeats words of a training case ("${copied.slice(0, 40)}..."): fix the cause, never paste the failure.`
    : null;
}

// ---- the train view ----

function trainViewOf(reports: readonly CaseReport[], cases: readonly EvalCase[]): TrainView {
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const train = reports.filter((report) => report.split === "train" && report.verdict !== "infra");
  const counts = new Map<string, FailureCount>();
  const bump = (key: string, example?: string) => {
    const found = counts.get(key) ?? { key, count: 0, ...(example ? { example } : {}) };
    found.count += 1;
    counts.set(key, found);
  };
  for (const report of train) {
    if (report.verdict === "pass") continue;
    for (const criterion of report.grade?.criteria ?? [])
      if (criterion.verdict !== "pass") bump(criterion.id, criterion.reasoning);
    if (report.grade?.predicted !== undefined)
      bump(`${report.grade.expected ?? "?"} -> ${report.grade.predicted}`);
  }
  return {
    cases: train.flatMap((report) => {
      const entry = byId.get(report.caseId);
      return entry
        ? [{ case: entry, output: report.output, grade: report.grade, verdict: report.verdict }]
        : [];
    }),
    failures: [...counts.values()].sort((left, right) => right.count - left.count),
  };
}

// ---- the loop ----

const sumUsage = (reports: readonly CaseReport[]): Usage =>
  reports.reduce(
    (total, report) => ({
      inputTokens: total.inputTokens + report.usage.inputTokens + report.judgeUsage.inputTokens,
      outputTokens: total.outputTokens + report.usage.outputTokens + report.judgeUsage.outputTokens,
      costUsdMicros:
        total.costUsdMicros + report.usage.costUsdMicros + report.judgeUsage.costUsdMicros,
    }),
    NO_USAGE,
  );

const costPerRun = (summary: Summary): number => {
  const runs = summary.train.runs + summary.heldOut.runs;
  return runs === 0
    ? 0
    : (summary.train.usage.costUsdMicros + summary.heldOut.usage.costUsdMicros) / runs;
};

/**
 * Climbs one declared surface for one objective and returns what it found as a proposal. Before the first round it measures the
 * noise of the baseline and checks the judge gives the same verdict twice. A round is kept only when the held-out score holds or
 * rises: for quality the training score must also rise by more than the noise; for cost the cost per run must fall by more than
 * a percent. Rounds that ran into infra errors count for nothing.
 */
export async function hillclimb(
  definition: EvalDefinition,
  options: HillclimbOptions,
): Promise<HillclimbResult> {
  const surface = definition.surfaces.find((entry) => entry.id === options.surface);
  if (!surface) throw new UndeclaredSurfaceError(options.surface);
  const minImprovement = options.minImprovement ?? 0.1;
  const noiseRepeats = Math.max(2, options.noiseRepeats ?? 2);
  const run = (candidate: Candidate, repeats: number) =>
    runEval(definition, {
      candidate,
      repeats,
      ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onReport ? { onReport: options.onReport } : {}),
    });

  // The baseline, repeated: its spread is the chance a round has to beat.
  const baselineRuns = [];
  for (let repeat = 0; repeat < noiseRepeats; repeat++)
    baselineRuns.push(await run({ values: {} }, 1));
  const allReports = baselineRuns.flatMap((entry) => entry.reports);
  const baseline = summarize(allReports);
  const baselineInfra = baseline.train.infraErrors + baseline.heldOut.infraErrors;
  if (baselineInfra > 0) throw new BaselineInfraError(baselineInfra);
  const noise = Math.max(
    spreadOf(
      baselineRuns.map((entry) => entry.summary),
      "train",
    ),
    spreadOf(
      baselineRuns.map((entry) => entry.summary),
      "heldOut",
    ),
  );
  if (noise > minImprovement) throw new NoiseTooHighError(noise, minImprovement);

  if (definition.grader.kind === "checklist") {
    const samples: StabilitySample[] = [];
    const seen = new Set<string>();
    for (const report of baselineRuns[0]?.reports ?? []) {
      const entry = definition.cases.find((candidate) => candidate.id === report.caseId);
      if (!entry || report.model === undefined || report.verdict === "infra" || seen.has(entry.id))
        continue;
      seen.add(entry.id);
      samples.push({ case: entry, output: report.output, model: report.model });
      if (samples.length >= (options.stabilitySamples ?? 5)) break;
    }
    assertStable(await checkJudgeStability(definition.grader, samples));
  }

  const rounds: RoundReport[] = [];
  let best: SurfaceValue = surface.current;
  let bestSummary = baseline;
  let bestReports = baselineRuns[baselineRuns.length - 1]?.reports ?? [];
  const tried: SurfaceValue[] = [best];
  let proposerUsage = NO_USAGE;
  let kept = 0;
  let idle = 0;
  let heldOutFlat = false;
  const patience = options.patience ?? 2;

  for (let round = 1; round <= (options.rounds ?? 3) && idle < patience; round++) {
    if (options.signal?.aborted) break;
    const train = trainViewOf(bestReports, definition.cases);
    const report = (rest: Omit<RoundReport, "round" | "before">): void => {
      const entry: RoundReport = { round, before: bestSummary, ...rest };
      rounds.push(entry);
      options.onRound?.(entry);
    };
    // The proposer gets copies: what it keeps or changes never reaches the eval, and nothing it throws costs the rounds already paid.
    let proposed: Awaited<ReturnType<Proposer["propose"]>>;
    try {
      proposed = await options.proposer.propose({
        surface: copyOf(surface),
        current: copyOf(best),
        objective: definition.objective,
        round,
        tried: copyOf(tried),
        train: copyOf(train),
      });
    } catch (error) {
      idle += 1;
      report({
        status: "no_proposal",
        reason: `The proposer failed: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    if (proposed?.usage) proposerUsage = addTo(proposerUsage, proposed.usage);
    if (!proposed) {
      idle += 1;
      report({ status: "no_proposal", reason: "The proposer had nothing worth trying." });
      continue;
    }
    const pasted = train.cases
      .filter((entry) => entry.verdict !== "pass")
      .flatMap((entry) => [...textsIn(entry.case.input), ...textsIn(entry.output)]);
    const problem = problemWith(
      surface,
      proposed.value,
      best,
      definition.grader.judgeModel,
      pasted,
    );
    // Only what the surface declares is kept: a proposer's extra fields, or a live reference of its own, never get in.
    const value = declaredValue(surface, proposed.value);
    tried.push(value);
    if (problem) {
      idle += 1;
      report({
        status: "invalid",
        reason: problem,
        candidate: proposed.value,
        ...(proposed.usage ? { proposerUsage: proposed.usage } : {}),
      });
      continue;
    }

    const result = await run({ values: { [surface.id]: proposed.value } }, 1);
    allReports.push(...result.reports);
    const after = result.summary;
    const verdict = decide(definition.objective, bestSummary, after, noise);
    if (verdict.accepted) {
      kept += 1;
      idle = 0;
      best = value;
      bestSummary = after;
      bestReports = result.reports;
      heldOutFlat ||= verdict.heldOutFlat;
    } else idle += 1;
    report({
      status: verdict.accepted ? "accepted" : "rejected",
      reason: verdict.reason,
      candidate: proposed.value,
      after,
      ...(verdict.heldOutFlat ? { heldOutFlat: true } : {}),
      ...(proposed.usage ? { proposerUsage: proposed.usage } : {}),
    });
  }

  const usage = addTo(sumUsage(allReports), proposerUsage);
  return {
    surface: surface.id,
    objective: definition.objective,
    baseline,
    noise,
    rounds,
    reports: allReports,
    proposal:
      kept === 0
        ? null
        : {
            surface: surface.id,
            kind: surface.kind,
            before: surface.current,
            after: best,
            objective: definition.objective,
            scores: { before: baseline, after: bestSummary },
            keptRounds: kept,
            heldOutFlat,
            usage,
          },
  };
}

const addTo = (left: Usage, right: Usage): Usage => ({
  inputTokens: left.inputTokens + right.inputTokens,
  outputTokens: left.outputTokens + right.outputTokens,
  costUsdMicros: left.costUsdMicros + right.costUsdMicros,
});

/** The accept rule, in one place. `before` is the baseline or the last kept change. */
export function decide(
  objective: Objective,
  before: Summary,
  after: Summary,
  noise: number,
): { accepted: boolean; reason: string; heldOutFlat: boolean } {
  if (after.train.infraErrors > 0 || after.heldOut.infraErrors > 0)
    return {
      accepted: false,
      reason: "The round had infra errors: it says nothing about the change.",
      heldOutFlat: false,
    };
  const heldBefore = before.heldOut.score ?? 0;
  const heldAfter = after.heldOut.score ?? 0;
  if (heldAfter < heldBefore)
    return {
      accepted: false,
      reason: "The held-out score dropped: the change is reverted.",
      heldOutFlat: false,
    };
  if (objective === "cost") {
    const cheaper = costPerRun(after) < costPerRun(before) * 0.99;
    return cheaper
      ? {
          accepted: true,
          reason: "The held-out score held and the cost per run fell.",
          heldOutFlat: false,
        }
      : { accepted: false, reason: "The cost per run did not fall.", heldOutFlat: false };
  }
  const gain = (after.train.score ?? 0) - (before.train.score ?? 0);
  if (gain <= noise)
    return {
      accepted: false,
      reason: "The training score did not rise by more than the noise.",
      heldOutFlat: false,
    };
  const flat = heldAfter === heldBefore;
  return {
    accepted: true,
    reason: flat
      ? "The training score rose and the held-out score held, with no held-out gain yet."
      : "The training and the held-out scores rose.",
    heldOutFlat: flat,
  };
}

// ---- proposers ----

export interface ModelProposerOptions {
  provider: AiProvider;
  /** The model that writes the change. Not the model under test and not the judge, by choice of whoever configures it. */
  model: string;
  pricing?: Pricing;
  maxOutputTokens?: number;
}

const PROPOSER_SYSTEM = [
  "You improve one text of an assistant: an instruction, or the description of a skill or a tool. Plain JSON object answers only.",
  "You get the current text, how many training cases failed each statement, and a few failing cases (input, the assistant's output, the judge's reason).",
  "Find the root cause and change that: rewrite the part that causes it, or add the rule that is missing. Make the smallest edit that does it, and keep what works.",
  "Never copy words from the cases into the text, and never write an example taken from them: the cases are for finding the cause only.",
  'Reply as {"text":"the whole new text"}.',
].join("\n");

const excerpt = (value: unknown, most = 1500): string =>
  (typeof value === "string" ? value : JSON.stringify(value)).slice(0, most);

/** Orders model and effort pairs from cheaper to dearer: by price of the model, then by the order the eval declares. */
function rankOf(surface: Extract<Surface, { kind: "model_effort" }>, pricing: Pricing) {
  const priced = (choice: ModelChoice) => {
    const price = pricing.priceOf(choice.model);
    return price.inputUsdMicrosPerMillionTokens + price.outputUsdMicrosPerMillionTokens;
  };
  const same = (left: ModelChoice, right: ModelChoice) =>
    left.model === right.model && left.effort === right.effort;
  const index = (choice: ModelChoice) =>
    surface.options.findIndex((option) => same(option, choice));
  const key = (choice: ModelChoice): [number, number] => [priced(choice), index(choice)];
  const compare = (left: ModelChoice, right: ModelChoice) => {
    const [leftPrice, leftIndex] = key(left);
    const [rightPrice, rightIndex] = key(right);
    return leftPrice - rightPrice || leftIndex - rightIndex;
  };
  return { compare, same };
}

/**
 * The proposer of the package. A model writes text changes (one per round, from the training view only); a model and effort pair
 * is moved by a rule that needs no model: for cost, to the dearest option that is still cheaper than the current one; for quality,
 * to the cheapest option that is dearer. An option already tried is never offered again.
 */
export function createProposer(options: Partial<ModelProposerOptions> = {}): Proposer {
  const pricing = options.provider
    ? pricingFor(options.provider, options.pricing)
    : (options.pricing ?? defaultPricing);
  return {
    async propose({ surface, current, objective, tried, train }) {
      if (surface.kind === "model_effort") {
        const { compare, same } = rankOf(surface, pricing);
        const now = current as ModelChoice;
        const open = surface.options
          .filter(
            (choice) => !tried.some((entry) => typeof entry !== "string" && same(entry, choice)),
          )
          .filter((choice) =>
            objective === "cost" ? compare(choice, now) < 0 : compare(choice, now) > 0,
          )
          .sort(compare);
        const pick = objective === "cost" ? open.at(-1) : open[0];
        return pick ? { value: pick } : null;
      }
      if (!options.provider || !options.model)
        throw new Error(
          "Proposing a text change needs a provider and a model: createProposer({ provider, model }).",
        );
      const failing = train.cases.filter((entry) => entry.verdict !== "pass").slice(0, 5);
      if (failing.length === 0) return null;
      // A model nobody priced is refused before it is paid for.
      await pricing.load?.(options.model);
      pricing.priceOf(options.model);
      const result = await options.provider.complete({
        model: options.model,
        system: PROPOSER_SYSTEM,
        messages: [
          {
            role: "user",
            content: JSON.stringify({
              kind: surface.kind,
              currentText: current,
              failuresByStatement: train.failures,
              failingCases: failing.map((entry) => ({
                input: excerpt(entry.case.input),
                output: excerpt(entry.output),
                reasons: entry.grade?.criteria
                  ?.filter((criterion) => criterion.verdict !== "pass")
                  .map((criterion) => `${criterion.id}: ${criterion.reasoning}`),
              })),
            }),
          },
        ],
        schemaName: "text_change",
        schema: { type: "object", required: ["text"], properties: { text: { type: "string" } } },
        maxOutputTokens: options.maxOutputTokens ?? 4000,
        temperature: 0,
      });
      const inputTokens = result.inputTokens ?? 0;
      const outputTokens = result.outputTokens ?? 0;
      const usage = {
        inputTokens,
        outputTokens,
        costUsdMicros:
          result.costMicros ?? pricing.costMicros(options.model, inputTokens, outputTokens),
      };
      try {
        const text = (extractJsonObject(result.content) as { text?: unknown }).text;
        return typeof text === "string" && text.trim() !== ""
          ? { value: text, usage }
          : { value: "", usage };
      } catch {
        return { value: "", usage };
      }
    },
  };
}
