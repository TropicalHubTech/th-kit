import { createFakeProvider, type FakeProvider } from "@tropicalhub/kit-ai";

// Fakes for testing an eval without a real model. The real call costs money and runs only when someone asks for it.

export { createFakeProvider };

export interface FakeJudgeOptions {
  /** Verdict of a statement by its id; any id not listed gets `otherwise`. */
  verdicts?: Record<string, "pass" | "fail">;
  otherwise?: "pass" | "fail";
  /** A function can decide from the whole request (the answer the judge is shown, for instance). */
  decide?: (statementId: string, request: { answer: string; material: unknown }) => "pass" | "fail";
  inputTokens?: number;
  outputTokens?: number;
}

/** A judge that answers from rules, deterministic: the verdict of each statement id in the request. */
export function createFakeJudge(options: FakeJudgeOptions = {}): FakeProvider {
  return createFakeProvider({
    defaultModel: "fake/judge",
    inputTokens: options.inputTokens ?? 10,
    outputTokens: options.outputTokens ?? 5,
    respond: (request) => {
      const asked = JSON.parse(request.messages[0]?.content ?? "{}") as {
        statements: { id: string }[];
        answer: string;
        material: unknown;
      };
      return {
        criteria: asked.statements.map(({ id }) => ({
          id,
          verdict:
            options.decide?.(id, { answer: asked.answer, material: asked.material }) ??
            options.verdicts?.[id] ??
            options.otherwise ??
            "pass",
          reasoning: "fake",
        })),
      };
    },
  });
}
