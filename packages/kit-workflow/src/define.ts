import { WorkflowDeclarationError } from "./errors.ts";
import {
  DEFAULT_POLICY,
  DONE,
  parseWith,
  type ActionStageSpec,
  type AgentStageSpec,
  type CheckStageSpec,
  type GateSpec,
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
        for (const [kind, transition] of Object.entries(stage.decisions)) {
          if (!("goto" in transition)) continue;
          const target = at(transition.goto, `${owner} decision "${kind}"`);
          const targetKind = stages[target]?.kind;
          if (target >= position || (targetKind !== "agent" && targetKind !== "check"))
            fail(
              `${owner} decision "${kind}" goes back to "${transition.goto}"`,
              "A rework goes back to an earlier agent or check stage.",
            );
          for (const name of transition.clear ?? []) {
            const cleared = at(name, `${owner} decision "${kind}" clear`);
            if (cleared >= position || stages[cleared]?.kind === "action")
              fail(
                `${owner} decision "${kind}" clears "${name}"`,
                "Only earlier agent or check outputs can be cleared; an action that ran cannot be undone.",
              );
          }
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
          const target = stages[at(effect.reopen, `signal "${name}"`)]?.kind;
          if (target !== "agent" && target !== "check")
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
