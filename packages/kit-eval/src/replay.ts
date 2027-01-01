import {
  pricingFor,
  runToolLoop,
  type AiProvider,
  type CompletionRequest,
  type Pricing,
} from "@tropicalhub/kit-ai";
import type { ToolDefinition } from "@tropicalhub/kit-tools";
import type { RecordedRequest, Transcript } from "@tropicalhub/kit-workflow";
import { ScopeMixError } from "./errors.ts";
import {
  type Candidate,
  type EvalCase,
  type EvalStep,
  type ModelChoice,
  type Surface,
  type SurfaceValue,
} from "./types.ts";

// Repeating one step from the transcript of a run, with its context locked: what the model gets is exactly what it got in the run
// (the request as recorded), and what a tool answered in the run is what it answers now. Only the declared surfaces change.

/** One tool run of the recording, served again when the replayed model asks the same thing. */
export interface RecordedToolRun {
  name: string;
  input: unknown;
  outcome: string;
  output?: unknown;
}

/** The input of a replayed step: the request as the first model call of the stage got it, and what its tools answered. */
export interface ReplayInput {
  request: RecordedRequest;
  tools: RecordedToolRun[];
}

/** Puts the candidate's values into a request. A surface with no value in the candidate keeps what the request has. */
export function applyCandidate(
  request: RecordedRequest,
  surfaces: readonly Surface[],
  candidate: Candidate,
): RecordedRequest {
  let applied = structuredClone(request);
  for (const surface of surfaces) {
    const value: SurfaceValue | undefined = candidate.values[surface.id];
    if (value === undefined) continue;
    if (surface.kind === "model_effort") {
      const choice = value as ModelChoice;
      applied = surface.apply
        ? surface.apply(applied, choice)
        : {
            ...applied,
            model: choice.model,
            ...(choice.effort === undefined ? {} : { effort: choice.effort }),
          };
    } else if (surface.apply) applied = surface.apply(applied, value as string);
    else if (surface.kind === "instruction") applied = { ...applied, system: value as string };
    else
      applied = {
        ...applied,
        tools: (applied.tools ?? []).map((tool) =>
          tool.name === surface.toolName ? { ...tool, description: value as string } : tool,
        ),
      };
  }
  return applied;
}

/** The order of the fields says nothing: jsonb does not keep it, and a model may write them in another one. */
const canonicalJson = (value: unknown): string | undefined =>
  JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  );

const sameJson = (left: unknown, right: unknown): boolean =>
  canonicalJson(left) === canonicalJson(right);

/** Tools that answer from the recording: the same name and input gets the recorded output, anything else fails like a broken tool. */
function recordedTools(
  specs: NonNullable<CompletionRequest["tools"]>,
  runs: readonly RecordedToolRun[],
  notes: { unrecordedCalls: number },
): ToolDefinition[] {
  const used = new Set<number>();
  return specs.map((spec): ToolDefinition => ({
    name: spec.name,
    description: spec.description,
    access: "public",
    inputSchema: spec.inputSchema as ToolDefinition["inputSchema"],
    outputSchema: {} as ToolDefinition["outputSchema"],
    async execute(input) {
      const at = runs.findIndex(
        (run, index) =>
          !used.has(index) &&
          run.name === spec.name &&
          run.outcome === "ok" &&
          sameJson(run.input, input),
      );
      if (at === -1) {
        notes.unrecordedCalls += 1;
        throw new Error("This call is not in the recording.");
      }
      used.add(at);
      return runs[at]?.output;
    },
  }));
}

export interface ReplayStepOptions {
  provider: AiProvider;
  pricing?: Pricing;
  /** Most model calls of the replayed loop (a plain answer is one). Default 4, like a workflow stage. */
  maxSteps?: number;
}

/**
 * The step that repeats a recorded model call (and its tool loop) with the candidate's values. The output is the text the model
 * answered. A model that fails is a throw, which the runner counts as noise of the plumbing and not as a wrong answer.
 */
export function replayStep(options: ReplayStepOptions): EvalStep<ReplayInput, string> {
  const pricing = pricingFor(options.provider, options.pricing);
  return async (input, candidate, context) => {
    const request = applyCandidate(input.request, context.surfaces, candidate);
    const notes = { unrecordedCalls: 0 };
    const tools = recordedTools(request.tools ?? [], input.tools, notes);
    const maxSteps = tools.length > 0 ? (options.maxSteps ?? 4) : 1;
    const result = await runToolLoop({
      provider: options.provider,
      request: request as unknown as CompletionRequest,
      tools,
      toolContext: { principal: null },
      maxSteps,
      budgetMicros: Number.MAX_SAFE_INTEGER,
      pricing,
      signal: context.signal,
    });
    if (!result.ok) {
      const code = result.reason === "provider" ? result.providerCode : undefined;
      throw new Error(`The replayed call failed: ${result.reason}${code ? ` (${code})` : ""}.`);
    }
    return {
      output: result.content,
      model: result.model,
      usage: {
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        costUsdMicros: result.costMicros,
      },
      notes,
    };
  };
}

// ---- cases from transcripts ----

export interface TranscriptCaseOptions<Expected> {
  /** The stage under test. */
  stage: string;
  /** The scope the eval belongs to. A transcript of another scope is refused, never skipped. */
  scope: string;
  /**
   * Picks the model call to replay among those of the accepted attempt: by default the first (the one the stage's own input
   * produced). Give a predicate to pick another, for a stage that makes several calls.
   */
  exchange?: (request: RecordedRequest) => boolean;
  /** The expected value of a closed case, when the transcript or a person knows it. */
  expected?: (transcript: Transcript) => Expected | undefined;
  /** Keep a transcript out (a run that was not concluded, a run a person marked as unusable). */
  accept?: (transcript: Transcript) => boolean;
}

/**
 * One case per transcript: the model call of the attempt that the run went on with (its last completed attempt) and the tool runs
 * of that attempt. A transcript of another scope throws `ScopeMixError`; one with no completed attempt of the stage is skipped.
 */
export function casesFromTranscripts<Expected = never>(
  transcripts: readonly Transcript[],
  options: TranscriptCaseOptions<Expected>,
): EvalCase<ReplayInput, Expected>[] {
  const cases: EvalCase<ReplayInput, Expected>[] = [];
  for (const transcript of transcripts) {
    if (transcript.scope !== options.scope)
      throw new ScopeMixError(
        `The transcript of run "${transcript.runId}" belongs to scope "${transcript.scope}", not "${options.scope}": a case never enters the set of another scope.`,
      );
    if (options.accept && !options.accept(transcript)) continue;
    const stage = transcript.stages.find((entry) => entry.stage === options.stage);
    const attempt = stage?.attempts.findLast((entry) => entry.end.type === "completed");
    if (!attempt) continue;
    const exchange = attempt.exchanges.find((entry) =>
      options.exchange ? options.exchange(entry.request) : true,
    );
    if (!exchange) continue;
    const expected = options.expected?.(transcript);
    cases.push({
      id: `${transcript.runId}:${options.stage}:${attempt.startSeq}`,
      scope: options.scope,
      input: {
        request: structuredClone(exchange.request),
        tools: attempt.exchanges.flatMap((entry) =>
          entry.tools.map((tool) => ({
            name: tool.name,
            input: structuredClone(tool.input),
            outcome: tool.outcome,
            ...(tool.output === undefined ? {} : { output: structuredClone(tool.output) }),
          })),
        ),
      },
      ...(expected === undefined ? {} : { expected }),
      source: `run ${transcript.runId}`,
    });
  }
  return cases;
}
