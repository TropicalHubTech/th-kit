import type { InstallEvent, InstallReport, RunningInstall } from "./install.ts";
import { startInstall } from "./install.ts";
import { makePlan } from "./plan.ts";
import type { Plan } from "./plan.ts";
import type { Project } from "./project.ts";

/** What a picker works with. Both pickers (the full screen and the simple one) get the same. */
export interface PickerSession {
  /** Null when there is no package.json: the person can still look around, and leaves with the command. */
  project: Project | null;
  plan(chosen: Iterable<string>): Plan;
  /** Only with a project. */
  install(
    plan: Plan,
    options: { guides: boolean; onEvent?: (event: InstallEvent) => void },
  ): RunningInstall;
}

export type PickerOutcome =
  | { kind: "closed" }
  /** Chosen with no project around: the command is printed for later. */
  | { kind: "command"; plan: Plan }
  | { kind: "report"; report: InstallReport };

export function createSession(project: Project | null): PickerSession {
  return {
    project,
    plan: (chosen) => makePlan(project, chosen),
    install(plan, options) {
      if (!project) throw new Error("There is no project to install into.");
      return startInstall(project, plan, options);
    },
  };
}
