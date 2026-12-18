import { EvalDeclarationError, ScopeMixError } from "./errors.ts";
import { createSplit, DEFAULT_HELD_OUT_SHARE, extendSplit } from "./split.ts";
import {
  SURFACE_KINDS,
  type EvalCase,
  type EvalDefinition,
  type EvalSpec,
  type Surface,
} from "./types.ts";

/**
 * Declares an eval and validates it now, with the fix in each message, so a wrong declaration stops at boot and not at the first
 * paid run. The split is drawn here, once, from the seed: it is part of the definition and never changes after the first round.
 */
export function defineEval<Input, Expected, Output>(
  spec: EvalSpec<Input, Expected, Output>,
): EvalDefinition<Input, Expected, Output> {
  const who = `eval "${spec.key}"`;
  if (!/^[a-z][a-z0-9_]{2,60}$/.test(spec.key))
    throw new EvalDeclarationError(`${who}: the key must be snake_case, 3 to 61 characters.`);
  if (spec.scope.trim() === "")
    throw new EvalDeclarationError(
      `${who}: declare the scope (the isolation key every case carries).`,
    );
  if (typeof spec.step !== "function")
    throw new EvalDeclarationError(`${who}: declare the step, the one thing an eval repeats.`);
  if (!spec.grader || typeof spec.grader.grade !== "function")
    throw new EvalDeclarationError(
      `${who}: declare a grader (checklistGrader, closedGrader or your own).`,
    );
  if (spec.objective !== "quality" && spec.objective !== "cost")
    throw new EvalDeclarationError(
      `${who}: the objective is "quality" or "cost", one per hillclimb.`,
    );
  assertCases(who, spec.scope, spec.cases);
  assertSurfaces(who, spec.surfaces);

  const heldOutShare = spec.heldOutShare ?? DEFAULT_HELD_OUT_SHARE;
  const ids = spec.cases.map((entry) => entry.id);
  const split = spec.split
    ? extendSplit(spec.split, ids)
    : createSplit(ids, spec.seed, heldOutShare);
  if (spec.split && spec.split.train.length + spec.split.heldOut.length === 0)
    throw new EvalDeclarationError(`${who}: the recorded split is empty.`);
  if (split.train.length === 0 || split.heldOut.length === 0)
    throw new EvalDeclarationError(
      `${who}: the split needs cases on both sides (train ${split.train.length}, held-out ${split.heldOut.length}); add cases, since a side without cases cannot tell a gain from overfit.`,
    );
  const { split: _kept, heldOutShare: _share, ...rest } = spec;
  return Object.freeze({ ...rest, split });
}

function assertCases(who: string, scope: string, cases: readonly EvalCase[]): void {
  if (cases.length === 0)
    throw new EvalDeclarationError(`${who}: add cases; an eval without them measures nothing.`);
  const seen = new Set<string>();
  for (const entry of cases) {
    if (entry.id.trim() === "") throw new EvalDeclarationError(`${who}: a case has no id.`);
    if (seen.has(entry.id))
      throw new EvalDeclarationError(`${who}: case "${entry.id}" appears twice; ids are unique.`);
    seen.add(entry.id);
    if (entry.scope !== scope)
      throw new ScopeMixError(
        `${who}: case "${entry.id}" belongs to scope "${entry.scope}", not "${scope}". A case of one scope never enters the set of another: load only the cases of "${scope}".`,
      );
    if (entry.hard && entry.hard.why.trim() === "")
      throw new EvalDeclarationError(
        `${who}: case "${entry.id}" is marked hard without saying why. A hard case enters only when a person can say why it is hard.`,
      );
  }
}

function assertSurfaces(who: string, surfaces: readonly Surface[]): void {
  if (surfaces.length === 0)
    throw new EvalDeclarationError(
      `${who}: declare at least one surface (an instruction, a skill or tool description, or a model and effort pair). A hillclimb changes only what is declared.`,
    );
  const seen = new Set<string>();
  for (const surface of surfaces) {
    if (!(SURFACE_KINDS as readonly string[]).includes(surface.kind))
      throw new EvalDeclarationError(
        `${who}: surface "${surface.id}" has kind "${surface.kind}"; the kinds are ${SURFACE_KINDS.join(", ")}. The engine, the loop and the gates are never surfaces.`,
      );
    if (seen.has(surface.id))
      throw new EvalDeclarationError(`${who}: surface "${surface.id}" is declared twice.`);
    seen.add(surface.id);
    if (surface.kind === "model_effort") {
      if (surface.options.length === 0)
        throw new EvalDeclarationError(
          `${who}: surface "${surface.id}" lists no options to move to.`,
        );
    } else {
      if (surface.current.trim() === "")
        throw new EvalDeclarationError(`${who}: surface "${surface.id}" has no current text.`);
      if (surface.kind === "skill_description" && !surface.apply)
        throw new EvalDeclarationError(
          `${who}: surface "${surface.id}" is a skill description: say where the skill is rendered in the request with apply.`,
        );
      if (surface.kind === "tool_description" && !surface.toolName && !surface.apply)
        throw new EvalDeclarationError(
          `${who}: surface "${surface.id}" is a tool description: give toolName or apply.`,
        );
    }
  }
}
