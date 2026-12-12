// Workflows declared for the kit-workflow benchmark. Every stage is free (a fake provider, checks that return nothing), so what
// the benchmark measures is the engine, the reducer, the store and the queue, never a model or a business rule.
import { createFakeProvider } from "../../packages/kit-ai/src/index.ts";
import {
  actionStage,
  agentStage,
  checkStage,
  choiceDecisionSpec,
  defineWorkflow,
  gateStage,
} from "../../packages/kit-workflow/src/index.ts";

export interface BenchInput {
  topic: string;
}

/** `count` check stages in a row: the cheapest step the engine has (no model, no person). */
export function checksWorkflow(
  key: string,
  count: number,
  options: { hang?: { stage: string; hangs: () => boolean } } = {},
) {
  return defineWorkflow<BenchInput>({
    key,
    policy: { maxStageAttempts: 3 },
    stages: Array.from({ length: count }, (_, index) => {
      const name = `step_${index + 1}`;
      return checkStage({
        name,
        check: async () => {
          if (options.hang?.stage === name && options.hang.hangs()) await new Promise(() => {});
          return [];
        },
      });
    }),
  });
}

/** `count` agent stages, each answered by the fake provider. Alternating with a check, as real flows tend to. */
export function agentsWorkflow(key: string, count: number) {
  return defineWorkflow<BenchInput>({
    key,
    policy: { maxStageAttempts: 3 },
    stages: Array.from({ length: count }, (_, index) => {
      const name = `step_${index + 1}`;
      return index % 2 === 0
        ? agentStage({
            name,
            system: "Write a short note about the topic.",
            input: {
              schema: (value) => value as { topic: string },
              build: ({ state }) => ({ topic: state.input.topic }),
            },
            output: {
              schema: (value) => {
                const { text } = value as { text?: unknown };
                if (typeof text !== "string") throw new Error("text is required");
                return { text };
              },
            },
          })
        : checkStage({ name, check: () => [] });
    }),
  });
}

/** check, a gate with two ways out, then an action behind the gate: the smallest flow with a human decision. */
export function gateWorkflow(key: string) {
  return defineWorkflow<BenchInput>({
    key,
    policy: { maxStageAttempts: 2 },
    stages: [
      checkStage({ name: "prepare", check: () => [] }),
      gateStage({
        name: "approval",
        reviews: "prepare",
        decisions: { approve: { to: "continue" }, reject: { discard: true } },
      }),
      actionStage({
        name: "finish",
        requires: "approval",
        perform: async () => ({ action: "finish", result: { ok: true } }),
      }),
    ],
  });
}

/** A workflow that accepts one signal and keeps it for the next agent stage: the way a long-lived log grows. */
export function signalsWorkflow(key: string) {
  return defineWorkflow<BenchInput>({
    key,
    policy: { maxStageAttempts: 2 },
    stages: [
      agentStage({
        name: "draft",
        system: "Write.",
        input: {
          schema: (value) => value as { topic: string },
          build: ({ state }) => ({ topic: state.input.topic }),
        },
        output: { schema: (value) => value as { text: string } },
      }),
    ],
    signals: {
      note: { payload: (value) => value, rules: [{ effects: [{ attach: true }] }] },
    },
  });
}

/** One agent stage that asks a person a choice and finishes once the answer is in its input. */
export function questionWorkflow(key: string) {
  return defineWorkflow<BenchInput>({
    key,
    policy: { maxStageAttempts: 3 },
    stages: [
      agentStage({
        name: "choose_path",
        system: "Ask which way to go, then answer.",
        input: {
          schema: (value) => value as { answered: boolean },
          build: ({ state }) => ({ answered: state.answers.choose_path !== undefined }),
        },
        outcomes: { needsDecision: choiceDecisionSpec() },
        output: { schema: (value) => value as { text: string } },
      }),
    ],
  });
}

export const questionProvider = () =>
  createFakeProvider({
    respond: (request) =>
      request.messages[0]?.content.includes('"answered":true')
        ? { outcome: "resolved", output: { text: "ok" } }
        : {
            outcome: "needs_decision",
            request: {
              kind: "choice",
              question: "Which path?",
              options: [
                { id: "a", label: "Fast", consequences: "Ships today.", recommended: true },
                { id: "b", label: "Slow", consequences: "Ships next week." },
              ],
            },
          },
  });

export const fakeProvider = () => createFakeProvider({ respond: () => ({ text: "ok" }) });
