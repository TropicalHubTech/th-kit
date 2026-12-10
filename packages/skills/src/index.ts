export { discoverSkills, findProjectRoot } from "./discover.ts";
export type { Discovery, SkillSource } from "./discover.ts";
export { installSkills, checkSkills, defaultOptions } from "./install.ts";
export type {
  SkillOptions,
  InstallResult,
  CheckResult,
  Action,
  Problem,
  Target,
} from "./install.ts";
export { validateSkillDir, findSkillDirs } from "./validate.ts";
export type { SkillReport } from "./validate.ts";
export { applyBlock, renderBlock } from "./agents-md.ts";
