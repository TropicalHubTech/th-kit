import { createFakeProvider } from "@tropicalhub/kit-ai";
import {
  actionStage,
  agentStage,
  createMemoryEventStore,
  createWorkflowEngine,
  defineWorkflow,
  gateStage,
} from "@tropicalhub/kit-workflow";

// A workflow with one model step, one human gate and one action behind the gate. The model drafts a note; a person approves,
// edits or asks for changes; only then does the action run. State is rebuilt from the event log, so a restart loses nothing.

interface Request {
  topic: string;
}

export const sent: string[] = [];

export const noteFlow = defineWorkflow<Request>({
  key: "note_flow",
  policy: { maxStageAttempts: 2, budgets: { runUsdMicros: 50_000 } },
  stages: [
    agentStage({
      name: "draft",
      system: "Write a short note about the topic.",
      // The model sees only what `build` returns, checked by `schema`: nothing else of the run reaches it.
      input: {
        schema: (value) => value as { topic: string; instruction?: string },
        build: ({ state }) => ({
          topic: state.input.topic,
          ...(state.feedback.draft ? { instruction: state.feedback.draft.text } : {}),
        }),
      },
      output: {
        schema: (value) => {
          const { text } = value as { text?: unknown };
          if (typeof text !== "string") throw new Error("text is required");
          return { text };
        },
      },
      checks: ({ text }) =>
        text.length > 280 ? [{ rule: "too_long", detail: "Keep it under 280 characters." }] : [],
    }),
    gateStage({
      name: "review",
      reviews: "draft",
      decisions: {
        approve: { to: "continue" },
        edit: { to: "continue" },
        request_changes: { goto: "draft", feedback: "instruction" },
        reject: { discard: true },
      },
    }),
    actionStage({
      name: "send",
      requires: "review",
      perform: async ({ state }) => {
        const { text } = state.approved.review as { text: string };
        sent.push(text);
        return { action: "send_note", result: { delivered: true } };
      },
    }),
  ],
});

export function createNoteEngine(provider = createFakeProvider()) {
  return createWorkflowEngine({ workflow: noteFlow, store: createMemoryEventStore(), provider });
}
