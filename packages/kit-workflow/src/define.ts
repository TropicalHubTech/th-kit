import { WorkflowDeclarationError } from "./errors.ts";
import {
  DEFAULT_POLICY,
  DONE,
  parseWith,
  type ActionStageSpec,
  type AgentStageSpec,
  type CheckStageSpec,
  type GateSpec,
  type GateTransition,
  type StageDeclaration,
  type Workflow,
  type WorkflowDeclaration,
} from "./types.ts";

// Declarations. Every stage is data plus the hooks the consumer supplies; the engine owns the order, the pauses and the log.

export const agentStage = <I, O, Input = any>(
  spec: AgentStageSpec<I, O, Input>,
): StageDeclaration => ({ kind: "agent", ...spec }) as StageDeclaration;
export const actionStage = <Input = any>(spec: ActionStageSpec<Input>): StageDeclaration => ({
  kind: "action",
  ...spec,
});
export const gateStage = <Input = any>(spec: GateSpec<Input>): StageDeclaration => ({
  kind: "gate",
  ...spec,
});
export const checkStage = <Input = any>(spec: CheckStageSpec<Input>): StageDeclaration => ({
  kind: "check",
  ...spec,
});

/** A stage that produces work, so a run can be sent back or forward to it. Internal: the index does not export it. */
export const isWork = (kind: string | undefined): boolean => kind === "agent" || kind === "check";

const NAME = /^[a-z][a-z0-9_]{0,59}$/;

/** Declares a workflow and checks the declaration now: a wrong one throws with the fix, at boot instead of at the first run. */
export function defineWorkflow<Input = unknown>(
  declaration: WorkflowDeclaration<Input>,
): Workflow<Input> {
  const who = `defineWorkflow("${declaration.key}")`;
  const fail = (problem: string, fix: string): never => {
    throw new WorkflowDeclarationError(`${who}: ${problem}. ${fix}`);
  };
  if (!NAME.test(declaration.key))
    fail(
      "the key must be lowercase letters, digits and underscores, starting with a letter",
      'Use a name like "support_ticket".',
    );
  if (declaration.stages.length === 0)
    fail(
      "there are no stages",
      "Declare at least one stage with agentStage, actionStage, gateStage or checkStage.",
    );

  const stages: StageDeclaration[] = [...declaration.stages, { kind: "terminal", name: DONE }];
  const index = new Map<string, number>();
  stages.forEach((stage, position) => {
    const implicit = position === stages.length - 1;
    if (!implicit) {
      if (!NAME.test(stage.name))
        fail(
          `stage name "${stage.name}" is not valid`,
          "Use lowercase letters, digits and underscores.",
        );
      if (stage.name === DONE)
        fail(
          `"${DONE}" is reserved`,
          "The workflow ends in an implicit terminal stage; rename yours.",
        );
    }
    if (index.has(stage.name))
      fail(`stage "${stage.name}" is declared twice`, "Stage names are unique: rename one.");
    index.set(stage.name, position);
  });
  const at = (name: string, owner: string): number => {
    const found = index.get(name);
    if (found === undefined)
      return fail(
        `${owner} points at "${name}", which is not a stage`,
        "Use a declared stage name.",
      );
    return found;
  };

  // Where the gates and signals send a run back to, and from which position (-1: from anywhere).
  const returns: Array<[source: number, target: number]> = [];

  stages.forEach((stage, position) => {
    const owner = `stage "${stage.name}"`;
    switch (stage.kind) {
      case "agent":
        if (typeof stage.system !== "string" || stage.system.trim() === "")
          fail(`${owner} has no system prompt`, "Pass system: the model's role and rules.");
        if (!stage.input?.schema || typeof stage.input.build !== "function")
          fail(
            `${owner} needs input: { schema, build }`,
            "The model sees only what build returns.",
          );
        if (!stage.output?.schema)
          fail(`${owner} needs output: { schema }`, "Pass a parse function or { parse }.");
        if (stage.skip) {
          const { to, when } = stage.skip;
          const target = at(to, `${owner} skip`);
          // What a gate target reviews is judged with the other gates, once every stage is known.
          if (
            typeof when !== "function" ||
            target <= position + 1 ||
            (stages[target]?.kind !== "gate" && !isWork(stages[target]?.kind))
          )
            fail(
              `${owner} skips to "${to}"`,
              "A skip needs `when` and jumps forward, over at least one stage, to an agent, check or gate.",
            );
        }
        if (stage.outcomes?.needsDecision) {
          const asks = stage.outcomes.needsDecision;
          if (!asks.request || typeof asks.decision !== "function")
            fail(
              `${owner} outcomes.needsDecision needs request and decision`,
              "Pass { request: schema, decision: (value, request) => Decision }.",
            );
        }
        break;
      case "action": {
        if (typeof stage.perform !== "function")
          fail(`${owner} has no perform`, "Pass perform: async (context) => ({ action, result }).");
        const gate = at(stage.requires, owner);
        if (stages[gate]?.kind !== "gate" || gate >= position)
          fail(
            `${owner} requires "${stage.requires}", which is not a gate that comes earlier`,
            "An action may only follow a human gate: declare the gate before it.",
          );
        break;
      }
      case "gate": {
        if (Object.keys(stage.decisions).length === 0)
          fail(
            `${owner} accepts no decision`,
            'Declare decisions, e.g. { approve: { to: "continue" } }.',
          );
        if (stage.reviews !== undefined && at(stage.reviews, owner) >= position)
          fail(
            `${owner} reviews "${stage.reviews}", which comes later`,
            "A gate reviews an earlier stage.",
          );
        const checkGoto = (
          label: string,
          transition: Extract<GateTransition, { goto: string }>,
        ): void => {
          const target = at(transition.goto, `${owner} ${label}`);
          if (target >= position || !isWork(stages[target]?.kind))
            fail(
              `${owner} ${label} goes back to "${transition.goto}"`,
              "A rework goes back to an earlier agent or check stage.",
            );
          returns.push([position, target]);
          const cleared =
            transition.clear ?? stages.slice(target, position).map((candidate) => candidate.name);
          for (const name of cleared) {
            const found = at(name, `${owner} ${label} clear`);
            if (found >= position || stages[found]?.kind === "action")
              fail(
                `${owner} ${label} would clear "${name}"`,
                "A rework cannot clear an action that already ran: go back to a stage after it, or list `clear` explicitly without actions.",
              );
          }
        };
        for (const [kind, transition] of Object.entries(stage.decisions))
          if ("goto" in transition) checkGoto(`decision "${kind}"`, transition);
        if (stage.requireRecommendation) {
          if (!stage.request || !stage.onNotRecommended)
            fail(
              `${owner} sets requireRecommendation`,
              "It needs `request` (with a recommendation) and `onNotRecommended` (back to an earlier stage, or { discard: true }).",
            );
        }
        if (stage.onNotRecommended) {
          if ("to" in stage.onNotRecommended)
            fail(
              `${owner} onNotRecommended goes forward`,
              "A request nobody recommends must go back or end the run: forward would skip the approval.",
            );
          if ("goto" in stage.onNotRecommended)
            checkGoto("onNotRecommended", stage.onNotRecommended);
        }
        if (stage.decisions.edit && stage.reviews === undefined)
          fail(
            `${owner} accepts "edit" but reviews no stage`,
            "Set reviews: the stage whose output the edit replaces.",
          );
        break;
      }
      case "check":
        if (typeof stage.check !== "function")
          fail(`${owner} has no check`, "Pass check: (context) => violations.");
        break;
      case "terminal":
        break;
    }
  });

  const signals = declaration.signals ?? {};
  for (const [name, spec] of Object.entries(signals)) {
    if (!NAME.test(name))
      fail(`signal name "${name}" is not valid`, "Use lowercase letters, digits and underscores.");
    if (!spec.payload)
      fail(
        `signal "${name}" has no payload schema`,
        "Pass payload: a parse function or { parse }.",
      );
    for (const rule of spec.rules)
      for (const effect of rule.effects) {
        if ("reopen" in effect) {
          const target = at(effect.reopen, `signal "${name}"`);
          returns.push([-1, target]);
          if (!isWork(stages[target]?.kind))
            fail(
              `signal "${name}" reopens "${effect.reopen}"`,
              "A signal can reopen only an agent or check stage.",
            );
        }
        if (
          "invalidate" in effect &&
          stages[at(effect.invalidate, `signal "${name}"`)]?.kind !== "gate"
        )
          fail(
            `signal "${name}" invalidates "${effect.invalidate}"`,
            "A signal can invalidate only a gate.",
          );
      }
  }

  // Judged last, with every way back known. What a skip passes over must leave nothing behind that is still needed.
  stages.forEach((stage, from) => {
    if (stage.kind !== "agent" || !stage.skip) return;
    const to = at(stage.skip.to, "skip");
    const isJumped = (position: number) => position > from && position < to;
    const owner = `stage "${stage.name}" skips to "${stage.skip.to}"`;
    stages.forEach((other, position) => {
      if (other.kind !== "gate" && other.kind !== "action") return;
      const needs = other.kind === "gate" ? other.reviews : other.requires;
      // In between, a gate or action depends on a jumped stage; anywhere else, on none of them.
      if (isJumped(position) !== (needs !== undefined && isJumped(at(needs, owner))))
        fail(
          `${owner}, past what "${other.name}" requires or reviews`,
          "Gates and actions in between need stages in between (a gate needs `reviews`), others none.",
        );
    });
    // Gates in between only run when the stages before them did, so their ways back are whole.
    for (const [source, target] of returns)
      if (!isJumped(source) && isJumped(target) && target > from + 1)
        fail(
          `${owner}, yet a rework or reopen enters halfway, at "${stages[target]?.name}"`,
          "Go back to the first jumped stage, or outside the jump.",
        );
  });

  const inputSchema = declaration.input;
  return {
    key: declaration.key,
    stages,
    signals,
    policy: { ...DEFAULT_POLICY, ...declaration.policy },
    ledger: declaration.ledger,
    parseInput: (value) => (inputSchema ? parseWith(inputSchema, value) : (value as Input)),
    indexOf: (stage) => at(stage, "indexOf"),
    stage: (name) => stages[at(name, "stage")] as StageDeclaration,
    next: (stage) => stages[at(stage, "next") + 1]?.name ?? null,
  };
}
