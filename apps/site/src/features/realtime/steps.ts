import type { Step } from "../scene/step";

export const LIVE_STEPS: readonly Step[] = [
  { name: "rest", ms: 700, clear: true },
  { name: "paid", ms: 1700 },
  { name: "off", ms: 1300, isPassing: true },
  { name: "packed", ms: 1300 },
  { name: "left", ms: 1500 },
  { name: "back", ms: 3000 },
  { name: "leave", ms: 450, isPassing: true },
];
