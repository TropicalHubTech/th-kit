import { gateStage } from "./define.ts";
import type {
  Decision,
  DecisionSpec,
  GateTransition,
  Schema,
  StageDeclaration,
  WorkflowState,
} from "./types.ts";

// Typed requests for the moments a person decides. Each kind has a request (what the person is shown), a decision (a union
// checked against the request) and the transitions it usually has. The kit knows no domain: texts, recipients and options are
// the consumer's. A gate (or an agent's `needs_decision`) uses these through `messagePreviewGate`, `choiceGate`,
// `criticalActionGate`, or builds its own from the parse functions.

/** What the author of a request advises. A request whose verdict is not `approve` never reaches a person when `requireRecommendation` is on. */
export interface Recommendation {
  verdict: "approve" | "reject";
  reason: string;
}

/** (a) A text that will go out as shown: the person can edit it and send it. */
export interface MessagePreviewRequest {
  kind: "message_preview";
  text: string;
  recipient?: string;
  channel?: string;
  note?: string;
}

export interface ChoiceOption {
  id: string;
  label: string;
  consequences: string;
  recommended?: boolean;
}

/** (b) Two or three ways to act, each with its consequences and exactly one recommended. */
export interface ChoiceRequest {
  kind: "choice";
  question: string;
  options: ChoiceOption[];
  /** Options that do not exclude each other may be chosen together. */
  multiple?: boolean;
}

/** (c) An action that is hard to undo: what it does, its impact, why, and what happens if it is refused. */
export interface CriticalActionRequest {
  kind: "critical_action";
  whatItDoes: string;
  impact: string;
  rationale: string;
  ifRejected?: string;
  recommendation: Recommendation;
}

const fail = (message: string): never => {
  throw new Error(message);
};
const record = (value: unknown, what: string): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : fail(`${what} must be an object`);
const text = (value: unknown, what: string): string =>
  typeof value === "string" && value.trim() !== ""
    ? value
    : fail(`${what} must be a non-empty text`);
const optionalText = (value: unknown, what: string): string | undefined =>
  value === undefined ? undefined : text(value, what);

export function parseRecommendation(value: unknown): Recommendation {
  const input = record(value, "recommendation");
  if (input.verdict !== "approve" && input.verdict !== "reject")
    fail('recommendation.verdict must be "approve" or "reject"');
  return {
    verdict: input.verdict as "approve" | "reject",
    reason: text(input.reason, "recommendation.reason"),
  };
}

export function parseMessagePreviewRequest(value: unknown): MessagePreviewRequest {
  const input = record(value, "the request");
  const recipient = optionalText(input.recipient, "recipient");
  const channel = optionalText(input.channel, "channel");
  const note = optionalText(input.note, "note");
  return {
    kind: "message_preview",
    text: text(input.text, "text"),
    ...(recipient ? { recipient } : {}),
    ...(channel ? { channel } : {}),
    ...(note ? { note } : {}),
  };
}

export function parseChoiceRequest(value: unknown): ChoiceRequest {
  const input = record(value, "the request");
  const options = Array.isArray(input.options) ? input.options : fail("options must be a list");
  if (options.length < 2 || options.length > 3) fail("a choice offers 2 or 3 options");
  const parsed = options.map((option, index): ChoiceOption => {
    const item = record(option, `options[${index}]`);
    return {
      id: text(item.id, `options[${index}].id`),
      label: text(item.label, `options[${index}].label`),
      consequences: text(item.consequences, `options[${index}].consequences`),
      ...(item.recommended === true ? { recommended: true } : {}),
    };
  });
  if (new Set(parsed.map((option) => option.id)).size !== parsed.length)
    fail("option ids must be unique");
  if (parsed.filter((option) => option.recommended).length !== 1)
    fail("exactly one option must be marked recommended");
  return {
    kind: "choice",
    question: text(input.question, "question"),
    options: parsed,
    ...(input.multiple === true ? { multiple: true } : {}),
  };
}

export function parseCriticalActionRequest(value: unknown): CriticalActionRequest {
  const input = record(value, "the request");
  const ifRejected = optionalText(input.ifRejected, "ifRejected");
  return {
    kind: "critical_action",
    whatItDoes: text(input.whatItDoes, "whatItDoes"),
    impact: text(input.impact, "impact"),
    rationale: text(input.rationale, "rationale"),
    ...(ifRejected ? { ifRejected } : {}),
    recommendation: parseRecommendation(input.recommendation),
  };
}

const base = (value: unknown): Decision => {
  const input = record(value, "the decision");
  return {
    ...input,
    decision: text(input.decision, "decision"),
    decidedBy: text(input.decidedBy, "decidedBy"),
  } as Decision;
};

/** Kinds this union does not know pass through untouched: the gate answers them with `decision_not_allowed`. */
export function parseMessagePreviewDecision(value: unknown): Decision {
  const decision = base(value);
  if (decision.decision === "edit") {
    const edited = record(decision.editedOutput, "editedOutput");
    text(edited.text, "editedOutput.text");
  }
  if (decision.decision === "request_changes") text(decision.instruction, "instruction");
  if (decision.decision === "reject") text(decision.comment, "comment");
  return decision;
}

export function parseChoiceDecision(value: unknown, request: ChoiceRequest): Decision {
  const decision = base(value);
  if (decision.decision === "choose") {
    const selection = Array.isArray(decision.selection)
      ? decision.selection
      : fail("selection must be a list of option ids");
    const ids = new Set(request.options.map((option) => option.id));
    for (const id of selection)
      if (!ids.has(id as string)) fail(`"${String(id)}" is not one of the options`);
    if (selection.length === 0) fail("choose at least one option");
    if (!request.multiple && selection.length !== 1) fail("this choice takes exactly one option");
    if (new Set(selection).size !== selection.length) fail("an option was chosen twice");
  }
  if (decision.decision === "reject") text(decision.comment, "comment");
  return decision;
}

export function parseCriticalActionDecision(value: unknown): Decision {
  const decision = base(value);
  if (decision.decision === "reject") text(decision.comment, "comment");
  return decision;
}

/** An agent's question has no gate to refuse a kind it does not take, so its spec does: a "choose" answers a choice, an "approve" a critical action. */
const onlyKinds = (value: unknown, kinds: readonly string[]): unknown => {
  const kind = record(value, "the decision").decision;
  return kinds.includes(kind as string)
    ? value
    : fail(
        `this request takes ${kinds.map((entry) => `"${entry}"`).join(" or ")}, not "${String(kind)}"`,
      );
};

/** Decision specs to give an agent stage's `outcomes.needsDecision`. */
export const choiceDecisionSpec = (
  options: { requireRecommendation?: boolean } = {},
): DecisionSpec<ChoiceRequest> => ({
  request: parseChoiceRequest,
  decision: (value, request) =>
    parseChoiceDecision(onlyKinds(value, ["choose", "reject"]), request),
  ...(options.requireRecommendation ? { requireRecommendation: true } : {}),
});
export const criticalActionDecisionSpec = (): DecisionSpec<CriticalActionRequest> => ({
  request: parseCriticalActionRequest,
  decision: (value) => parseCriticalActionDecision(onlyKinds(value, ["approve", "reject"])),
  requireRecommendation: true,
});

type Build<Input, R> = (context: { state: WorkflowState<Input> }) => R | Promise<R>;

/** A gate that previews a text: approve sends it as shown, edit replaces it, request_changes sends the run back with the instruction, reject discards. */
export function messagePreviewGate<Input = any>(spec: {
  name: string;
  /** The stage that wrote the text; its output is what `approve` approves. */
  reviews: string;
  /** Where `request_changes` goes back to. */
  reworkTo: string;
  build: Build<Input, MessagePreviewRequest>;
  /** Checks the replacement an `edit` brings (return violations to refuse it). */
  validateEdit?: (
    editedOutput: unknown,
    context: { state: WorkflowState<Input> },
  ) => ReturnType<NonNullable<Parameters<typeof gateStage>[0]["validate"]>>;
}): StageDeclaration {
  return gateStage<Input>({
    name: spec.name,
    reviews: spec.reviews,
    request: {
      schema: parseMessagePreviewRequest as Schema<MessagePreviewRequest>,
      build: spec.build,
    },
    decision: (value) => parseMessagePreviewDecision(value),
    decisions: {
      approve: { to: "continue" },
      edit: { to: "continue" },
      request_changes: { goto: spec.reworkTo, feedback: "instruction" },
      reject: { discard: true },
    },
    ...(spec.validateEdit ? { validate: spec.validateEdit } : {}),
  });
}

/** A gate that asks for one option (or several, when `multiple`): `choose` continues, `reject` takes `onReject` (default: end the run). */
export function choiceGate<Input = any>(spec: {
  name: string;
  build: Build<Input, ChoiceRequest>;
  onReject?: GateTransition;
}): StageDeclaration {
  return gateStage<Input>({
    name: spec.name,
    request: { schema: parseChoiceRequest as Schema<ChoiceRequest>, build: spec.build },
    decision: (value, request) => parseChoiceDecision(value, request),
    decisions: { choose: { to: "continue" }, reject: spec.onReject ?? { discard: true } },
  });
}

/**
 * A gate for an action that is hard to undo. It opens only when the request itself recommends approving; otherwise the run takes
 * `onNotRecommended` and the reason goes to the log, so nobody is asked to approve what the author does not recommend.
 */
export function criticalActionGate<Input = any>(spec: {
  name: string;
  build: Build<Input, CriticalActionRequest>;
  onReject: GateTransition;
  onNotRecommended: Exclude<GateTransition, { to: "continue" }>;
  reviews?: string;
}): StageDeclaration {
  return gateStage<Input>({
    name: spec.name,
    ...(spec.reviews ? { reviews: spec.reviews } : {}),
    request: {
      schema: parseCriticalActionRequest as Schema<CriticalActionRequest>,
      build: spec.build,
    },
    decision: (value) => parseCriticalActionDecision(value),
    requireRecommendation: true,
    onNotRecommended: spec.onNotRecommended,
    decisions: { approve: { to: "continue" }, reject: spec.onReject },
  });
}
