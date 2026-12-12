/** Base class of every rule the engine enforces. `code` is stable (map it to an HTTP status or a message); the text says the fix. */
export class WorkflowError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

/** The workflow declaration is wrong. Thrown at boot by `defineWorkflow` and `createWorkflowEngine`, with the fix in the text. */
export class WorkflowDeclarationError extends WorkflowError {
  constructor(message: string) {
    super("workflow_declaration", message);
  }
}

/** An event sequence that would break the state machine (a skipped or reordered stage, a wrong attempt number, ...). */
export class InvariantError extends WorkflowError {
  constructor(message: string) {
    super("invariant_violation", message);
  }
}

export class ApprovalRequiredError extends WorkflowError {
  constructor(
    readonly stage: string,
    readonly gate: string,
  ) {
    super(
      "approval_required",
      `Stage "${stage}" needs the approval of gate "${gate}", and the log holds none. Decide the gate first.`,
    );
  }
}

export class GateNotOpenError extends WorkflowError {
  constructor(
    readonly gate: string,
    readonly currentStage: string,
  ) {
    super(
      "gate_not_open",
      `Gate "${gate}" is not waiting for a decision (current stage: "${currentStage}"). Read the run's state before deciding.`,
    );
  }
}

export class DecisionNotAllowedError extends WorkflowError {
  constructor(
    readonly gate: string,
    readonly decision: string,
  ) {
    super(
      "decision_not_allowed",
      `Gate "${gate}" does not accept the decision "${decision}". Declare it in the gate's \`decisions\` or send another one.`,
    );
  }
}

/** The decision is incomplete (a rework needs its comment or instruction) or its edited output broke the gate's `validate` hook. */
export class DecisionInvalidError extends WorkflowError {
  constructor(
    message: string,
    readonly violations: readonly { rule: string; detail: string }[] = [],
  ) {
    super("decision_invalid", message);
  }
}

/** The question is not open: the run is not waiting for an answer, or it waits for another question than the one named. */
export class DecisionNotOpenError extends WorkflowError {
  constructor(
    readonly status: string,
    readonly requestSeq?: number,
  ) {
    super(
      "decision_not_open",
      `The run is not waiting for ${requestSeq === undefined ? "an answer" : `the answer to question ${requestSeq}`} (status: ${status}). Read the run's state, and answer the question it shows now.`,
    );
  }
}

/** Someone answered this question first (first answer wins). Nothing was written; read the run to see what it did next. */
export class DecisionAlreadyAnsweredError extends WorkflowError {
  constructor(
    readonly requestSeq: number,
    readonly answeredBy: string,
  ) {
    super(
      "decision_already_answered",
      `Question ${requestSeq} was already answered by ${answeredBy}; the first answer wins. Read the run's state to see how it went on.`,
    );
  }
}

export class NotResumableError extends WorkflowError {
  constructor(readonly status: string) {
    super(
      "not_resumable",
      `A run in status "${status}" cannot be resumed; only paused_budget, needs_intervention or an interrupted running run can.`,
    );
  }
}

/** A run only changes version while paused (gate, decision, budget, intervention): a step in flight would run half under each version. */
export class VersionChangeNotAllowedError extends WorkflowError {
  constructor(readonly status: string) {
    super(
      "version_change_not_allowed",
      `A run in status "${status}" cannot change version. Wait until it is paused (waiting_gate, waiting_decision, paused_budget or needs_intervention); a finished run keeps the version it was decided under.`,
    );
  }
}

/** `assign` found another owner than the one the caller expected: someone else took the run first. */
export class OwnerConflictError extends WorkflowError {
  constructor(readonly currentOwner: string | null) {
    super(
      "owner_conflict",
      `The run is held by ${currentOwner ?? "no one"}, not by the expected owner. Read it again before taking it over.`,
    );
  }
}

export class BudgetStillExceededError extends WorkflowError {
  constructor() {
    super(
      "budget_still_exceeded",
      "The budget is still exceeded. Resume with an extra budget large enough for the paused stage.",
    );
  }
}

export class RunNotFoundError extends WorkflowError {
  constructor(readonly runId: string) {
    super("run_not_found", `Run "${runId}" has no events. Check the id or start the run first.`);
  }
}

export class RunAlreadyExistsError extends WorkflowError {
  constructor(readonly runId: string) {
    super("run_already_exists", `Run "${runId}" already exists. Use another id, or continue it.`);
  }
}

/**
 * Thrown by `perform` (or `precheck`) when running the action again on its own could repeat the effect, such as a send whose answer
 * never came: the run goes to a person at once, and only `resume` runs it again.
 */
export class ActionNotRetryableError extends WorkflowError {
  constructor(message: string) {
    super("action_not_retryable", message);
  }
}

/**
 * Thrown by `perform` to state that this attempt certainly left nothing outside (the request never left, or the other side
 * refused it). The attempt does not count as possibly executed, so a signal back applies without asking anyone. It says nothing
 * about other attempts, and it changes no retry rule. A plain error means the outcome is unknown.
 */
export class ActionNotPerformedError extends WorkflowError {
  constructor(message: string) {
    super("action_not_performed", message);
  }
}

/** A signal is waiting on an action that might have run: `resume` must say what to do with the one the person saw. */
export class HeldSignalError extends WorkflowError {
  constructor(runId: string, detail: string) {
    super("held_signal_pending", `Run "${runId}": ${detail}`);
  }
}

/** Another writer appended first (or the caller's `expectedLastSeq` is wrong). Nothing was written; reload and try again. */
export class ConcurrencyError extends WorkflowError {
  constructor(runId: string) {
    super(
      "concurrency_conflict",
      `Run "${runId}" was changed by another operation. Reload its state and try again.`,
    );
  }
}

export class UnknownSignalError extends WorkflowError {
  constructor(name: string, known: readonly string[]) {
    super(
      "unknown_signal",
      `The workflow declares no signal "${name}". Declared: ${known.length > 0 ? known.join(", ") : "none"}. Add it to \`signals\` in defineWorkflow.`,
    );
  }
}

export class SignalInvalidError extends WorkflowError {
  constructor(name: string, reason: string) {
    super("signal_invalid", `Signal "${name}" has an invalid payload: ${reason}`);
  }
}
