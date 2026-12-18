import { createFakeProvider } from "@tropicalhub/kit-ai";
import {
  agentStage,
  createMemoryEventStore,
  createMemoryTranscriptStore,
  createWorkflowEngine,
  defineWorkflow,
  listTranscripts,
} from "@tropicalhub/kit-workflow";
import {
  casesFromTranscripts,
  checklistGrader,
  defineEval,
  hillclimb,
  replayStep,
  type Surface,
} from "@tropicalhub/kit-eval";
import { createFakeJudge } from "@tropicalhub/kit-eval/testing";

// An eval of one agent step, from the transcripts of real runs: record the runs, turn each into a case, declare the eval with a
// checklist judge and one surface, and let the hillclimb try one change at a time. Every model here is a fake, so it costs nothing.

interface Request {
  account: string;
  topic: string;
}

const workflow = defineWorkflow<Request>({
  key: "note_flow",
  stages: [
    agentStage({
      name: "draft",
      system: "Write a short note.",
      input: { schema: (value) => value, build: ({ state }) => ({ topic: state.input.topic }) },
      output: { schema: (value) => value as { note: string } },
    }),
  ],
});

/** Runs the flow for a few topics of one account and returns the cases of its `draft` stage. */
export async function recordCases(account: string, topics: string[]) {
  const events = createMemoryEventStore();
  const transcripts = createMemoryTranscriptStore();
  const provider = createFakeProvider({ respond: () => ({ note: "a note" }) });
  const engine = createWorkflowEngine<Request>({
    workflow,
    store: events,
    provider,
    models: "vendor/writer",
    // The scope isolates the runs of one account: a case of another account can never enter this eval.
    transcript: { store: transcripts, scope: (input) => input.account },
  });
  for (const [index, topic] of topics.entries())
    await engine.start({ runId: `run-${index}`, input: { account, topic } });
  const all = await listTranscripts({ workflow, events, transcripts }, account);
  return casesFromTranscripts(all, { stage: "draft", scope: account });
}

const instruction: Surface = {
  id: "instruction",
  kind: "instruction",
  current: "Write a short note.",
};

export async function improveNotes(account: string, topics: string[]) {
  const cases = await recordCases(account, topics);
  // The replayed step answers better when the instruction carries a rule the fake knows about.
  const writer = createFakeProvider({
    respond: (request) => ({
      note: request.system.includes("cite the source") ? "cited note" : "bare note",
    }),
  });
  const judge = createFakeJudge({
    decide: (_id, { answer }) => (answer.includes("cited") ? "pass" : "fail"),
  });
  const notes = defineEval({
    key: "note_quality",
    scope: account,
    cases,
    seed: "note-quality-1",
    step: replayStep({ provider: writer }),
    grader: checklistGrader({
      criteria: [{ id: "cites_source", statement: "The note cites its source." }],
      judge: { provider: judge, model: "fake/judge" },
      material: () => ({}),
    }),
    surfaces: [instruction],
    objective: "quality",
  });
  // A real run uses createProposer({ provider, model }); this one offers the rule the fake writer reacts to.
  const proposer = { propose: async () => ({ value: "Write a short note and cite the source." }) };
  return hillclimb(notes, { surface: "instruction", proposer });
}
