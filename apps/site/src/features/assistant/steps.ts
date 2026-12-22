import type { Step } from "../scene/step";

export const CHAT_STEPS: readonly Step[] = [
  { name: "rest", ms: 700, clear: true },
  { name: "ask", ms: 1500 },
  { name: "reserve", ms: 1700 },
  { name: "tool", ms: 1700 },
  { name: "answer", ms: 1500 },
  { name: "settle", ms: 2800 },
  { name: "leave", ms: 450, isPassing: true },
];
