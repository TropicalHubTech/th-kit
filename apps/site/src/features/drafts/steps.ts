import type { Step } from "../scene/step";

export const FORM_STEPS: readonly Step[] = [
  { name: "rest", ms: 500, clear: true },
  { name: "typing", ms: 2500 },
  { name: "here", ms: 1200 },
  { name: "there", ms: 1300 },
  { name: "closed", ms: 1100, isPassing: true },
  { name: "phone", ms: 3400 },
];
