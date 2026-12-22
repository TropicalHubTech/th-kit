import type { Step } from "../scene/step";

export const DESK_STEPS: readonly Step[] = [
  { name: "rest", ms: 700, clear: true },
  { name: "order", ms: 2100 },
  { name: "typing", ms: 1500 },
  { name: "saved", ms: 1000 },
  { name: "upload", ms: 900 },
  { name: "drop", ms: 1200, isPassing: true },
  { name: "resume", ms: 1500 },
  { name: "queued", ms: 800 },
  { name: "sent", ms: 1500 },
  { name: "signin", ms: 500, isPassing: true },
  { name: "code", ms: 1200, isPassing: true, clear: true },
  { name: "welcome", ms: 1100, isPassing: true },
];
