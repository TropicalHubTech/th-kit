/** Base class of every rule the package enforces. `code` is stable; the text says the fix. */
export class EvalError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

/** The declaration is wrong. Thrown by `defineEval` when the eval is declared, with the fix in the text. */
export class EvalDeclarationError extends EvalError {
  constructor(message: string) {
    super("eval_declaration", message);
  }
}

/** A case of another scope reached an eval, a split or a run. Cases never cross scopes. */
export class ScopeMixError extends EvalError {
  constructor(message: string) {
    super("scope_mix", message);
  }
}

/** The judge model is the model under test: a model never grades its own answer. */
export class JudgeIsTestedModelError extends EvalError {
  constructor(readonly model: string) {
    super(
      "judge_is_tested_model",
      `The judge model "${model}" is the model under test: choose another model to judge, so a model never grades its own answer.`,
    );
  }
}

/** The judge gave different verdicts for the same output: the grader is not trustworthy yet. */
export class UnstableJudgeError extends EvalError {
  constructor(readonly unstable: readonly string[]) {
    super(
      "unstable_judge",
      `The judge changed its verdict on the same output for ${unstable.join(", ")}: make the statements binary and unambiguous, or use a more capable judge, before climbing.`,
    );
  }
}

/** The score moves by chance more than the smallest gain worth acting on: a round could not be told from luck. */
export class NoiseTooHighError extends EvalError {
  constructor(
    readonly noise: number,
    readonly minImprovement: number,
  ) {
    super(
      "noise_too_high",
      `The baseline moved by ${noise.toFixed(3)} between repeats, more than the smallest gain worth acting on (${minImprovement}): add cases or repeats before spending a round.`,
    );
  }
}

/** The baseline itself ran into plumbing failures, so a round cannot be compared with it. */
export class BaselineInfraError extends EvalError {
  constructor(readonly infraErrors: number) {
    super(
      "baseline_infra",
      `${infraErrors} call(s) of the baseline failed in the plumbing (provider, network, tool), not in the model: fix that and run again, since a round compared with a partial baseline proves nothing.`,
    );
  }
}

/** A hillclimb asked to change something that is not a declared surface. */
export class UndeclaredSurfaceError extends EvalError {
  constructor(id: string) {
    super(
      "undeclared_surface",
      `"${id}" is not a declared surface of this eval: a hillclimb changes only what the eval declares.`,
    );
  }
}
