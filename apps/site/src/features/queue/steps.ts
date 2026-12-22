import type { Step } from "../scene/step";

export const RUN_STEPS: readonly Step[] = [
  { name: "rest", ms: 1400, clear: true },
  { name: "enqueue", ms: 1900 },
  { name: "handler", ms: 2100 },
  { name: "stop", ms: 1900 },
  { name: "retry", ms: 2300 },
  { name: "take", ms: 2100 },
  { name: "done", ms: 2600 },
  { name: "leave", ms: 500, isPassing: true },
];
