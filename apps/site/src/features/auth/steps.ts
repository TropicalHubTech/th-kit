import type { Step } from "../scene/step";

export const DOORS_STEPS: readonly Step[] = [
  { name: "rest", ms: 900, clear: true },
  { name: "typed", ms: 1300 },
  { name: "sending", ms: 1000, isPassing: true },
  { name: "decided", ms: 3400 },
];
