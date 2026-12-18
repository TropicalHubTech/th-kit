import type { RecordedRequest } from "@tropicalhub/kit-workflow";

// The vocabulary of the package. Money is millionths of a US dollar (integers), like in kit-ai and kit-workflow.

export type Split = "train" | "held_out";
/** `unclear` is a verdict of its own: it is never folded into `pass` or `fail`, and a closed grader never folds it into a value. */
export type Verdict = "pass" | "fail" | "unclear";

/** What the cost of a step or a judge call adds up to. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsdMicros: number;
}

export const NO_USAGE: Usage = { inputTokens: 0, outputTokens: 0, costUsdMicros: 0 };

export const addUsage = (left: Usage, right: Usage): Usage => ({
  inputTokens: left.inputTokens + right.inputTokens,
  outputTokens: left.outputTokens + right.outputTokens,
  costUsdMicros: left.costUsdMicros + right.costUsdMicros,
});

/** One thing to repeat and grade. `input` is what the step under test receives; `expected` is what a closed grader compares to. */
export interface EvalCase<Input = unknown, Expected = unknown> {
  id: string;
  /** The isolation key. Every case of one eval has the scope of the eval: a case never enters the set of another scope. */
  scope: string;
  input: Input;
  expected?: Expected;
  /** Where it came from, for people (a run id, a report). */
  source?: string;
  /** Set when the case was picked because it is hard: a person must be able to say why before it enters. */
  hard?: { why: string };
}

// ---- surfaces: what a hillclimb may change ----

export interface ModelChoice {
  model: string;
  /** The effort level the consumer's provider understands; absent for a model that has none. */
  effort?: string;
}

export type SurfaceValue = string | ModelChoice;

interface SurfaceBase {
  /** Unique in the eval. */
  id: string;
}

/** A text the consumer can change cheaply and revert: an instruction, the description of a skill or of a tool. */
export interface TextSurface extends SurfaceBase {
  kind: "instruction" | "skill_description" | "tool_description";
  /** The text in force now. */
  current: string;
  /** The longest text a proposal may have. Default 8000. */
  maxChars?: number;
  /** `tool_description`: the tool whose description this is. */
  toolName?: string;
  /**
   * Puts a candidate text into the request a step replays. Defaults: `instruction` replaces `system`, `tool_description` replaces
   * the description of `toolName`. A `skill_description` has no default: only the consumer knows where the skill is rendered.
   */
  apply?: (request: RecordedRequest, value: string) => RecordedRequest;
}

/** The model and effort a step runs with. */
export interface ModelEffortSurface extends SurfaceBase {
  kind: "model_effort";
  current: ModelChoice;
  /** The pairs a hillclimb may move to (the current one may be among them). */
  options: readonly ModelChoice[];
  apply?: (request: RecordedRequest, value: ModelChoice) => RecordedRequest;
}

export type Surface = TextSurface | ModelEffortSurface;

export const SURFACE_KINDS = [
  "instruction",
  "skill_description",
  "tool_description",
  "model_effort",
] as const;

/** The value of each surface a run uses. A surface that is absent keeps its `current` value. */
export interface Candidate {
  values: Record<string, SurfaceValue>;
}

// ---- the step under test ----

export interface StepResult<Output = unknown> {
  output: Output;
  /** The model that produced it: a judge must be another one. */
  model: string;
  usage: Usage;
  /** What the step noticed that is not the output (calls the recording could not answer, for instance). */
  notes?: Record<string, unknown>;
}

export interface StepContext {
  surfaces: readonly Surface[];
  signal?: AbortSignal | undefined;
}

/** The one thing an eval repeats. A throw is plumbing noise (`infra`), not a failure of the model. */
export type EvalStep<Input = any, Output = any> = (
  input: Input,
  candidate: Candidate,
  context: StepContext,
) => Promise<StepResult<Output>>;

// ---- graders ----

export interface CriterionGrade {
  id: string;
  verdict: Verdict;
  reasoning: string;
}

export interface Grade {
  verdict: Verdict;
  /** A checklist: the verdict of each statement. The case passes only when every required one passes. */
  criteria?: CriterionGrade[];
  /** A closed grader: what the step answered, and what was expected. */
  predicted?: string;
  expected?: string;
  detail?: string;
  /** What the judge cost. Never part of the cost of the step. */
  usage?: Usage;
  judgeModel?: string;
}

export interface GradeContext<Input = any, Expected = any, Output = any> {
  case: EvalCase<Input, Expected>;
  output: Output;
  /** The model that produced the output. */
  model: string;
}

export interface Grader<Input = any, Expected = any, Output = any> {
  kind: "checklist" | "closed" | "custom";
  /** Set by a grader that asks a model: it must not be the model under test. */
  judgeModel?: string;
  grade(context: GradeContext<Input, Expected, Output>): Promise<Grade>;
}

// ---- the declaration ----

export type Objective = "quality" | "cost";

export interface EvalSpec<Input = any, Expected = any, Output = any> {
  key: string;
  /** The isolation key of the eval: every case has it. */
  scope: string;
  cases: readonly EvalCase<Input, Expected>[];
  step: EvalStep<Input, Output>;
  grader: Grader<Input, Expected, Output>;
  /** What a hillclimb may change, and nothing else. The engine, the loop and the gates are never a surface. */
  surfaces: readonly Surface[];
  /** One per hillclimb: better answers, or a lower cost with answers at least as good. */
  objective: Objective;
  /** The fixed draw of the split. Written down with the eval and never changed after the first round. */
  seed: string;
  /** The share of cases held out, between 0 and 0.5 (default 0.3). */
  heldOutShare?: number;
  /** An earlier split to keep (cases it does not know are assigned by the same rule). */
  split?: SplitRecord;
}

export interface SplitRecord {
  seed: string;
  heldOutShare: number;
  train: string[];
  heldOut: string[];
}

export interface EvalDefinition<Input = any, Expected = any, Output = any> extends Omit<
  EvalSpec<Input, Expected, Output>,
  "split" | "heldOutShare"
> {
  readonly split: SplitRecord;
}

// ---- reports ----

export interface CaseReport {
  evalKey: string;
  caseId: string;
  scope: string;
  split: Split;
  repeat: number;
  /** `infra`: the step or the judge failed for a reason that says nothing about the model (timeout, provider error). */
  verdict: Verdict | "infra";
  grade?: Grade;
  output?: unknown;
  model?: string;
  usage: Usage;
  judgeUsage: Usage;
  notes?: Record<string, unknown>;
  infra?: string;
  /** The values of the surfaces the run used. */
  candidate: Candidate;
  durationMs: number;
  at: string;
}

export interface SplitSummary {
  split: Split;
  /** Distinct cases that ran. */
  cases: number;
  /** Runs (a case repeated twice is two runs). */
  runs: number;
  /** Runs that were graded (not `infra`). */
  scored: number;
  passes: number;
  /** passes / scored; null when nothing was scored. */
  score: number | null;
  /** The 95% Wilson interval of the score. */
  interval: [number, number] | null;
  unclear: number;
  infraErrors: number;
  /** What the steps cost, judge calls apart. */
  usage: Usage;
  costPerRunUsdMicros: number;
}

export interface Summary {
  train: SplitSummary;
  heldOut: SplitSummary;
}
