# @tropicalhub/kit-workflow

Declarative agentic workflows for Bun: stages in a fixed order (`agent`, `action`, `gate`, `check`), run state rebuilt from an append-only event log, human gates that pause at no cost, budgets, bounded retries that end in a person with the state preserved, idempotent external signals, and conformance suites. Generic: it knows nothing about tickets, CRMs or ERPs.

```ts
import { createFakeProvider } from "@tropicalhub/kit-ai";
import {
  actionStage,
  agentStage,
  createMemoryEventStore,
  createWorkflowEngine,
  defineWorkflow,
  gateStage,
} from "@tropicalhub/kit-workflow";

const flow = defineWorkflow<{ topic: string }>({
  key: "note_flow",
  stages: [
    agentStage({
      name: "draft",
      system: "Write a short note.",
      input: { schema: (v) => v, build: ({ state }) => ({ topic: state.input.topic }) },
      output: { schema: (v) => v as { text: string } },
    }),
    gateStage({
      name: "review",
      reviews: "draft",
      decisions: {
        approve: { to: "continue" },
        request_changes: { goto: "draft", feedback: "instruction" },
      },
    }),
    actionStage({
      name: "send",
      requires: "review",
      perform: async ({ state }) => ({ action: "send", result: { sent: state.approved.review } }),
    }),
  ],
});
const engine = createWorkflowEngine({
  workflow: flow,
  store: createMemoryEventStore(),
  provider: createFakeProvider(),
});
await engine.start({ runId: "r1", input: { topic: "launch" } }); // stops at the gate
await engine.decide("r1", "review", { decision: "approve", decidedBy: "editor" }); // the action runs only now
```

- **Order is data.** The code decides the next stage; no model picks, skips or reorders one.
- **Approvals are checked twice.** The reducer and the executor each refuse an action without its gate's approval.
- **Isolated input.** A model sees only the typed package the stage builds, nothing else of the run.
- **Replay.** State is `reduceEvents(workflow, log)`; a new process resumes exactly where the last one stopped.
- **Money** in micro-dollars, priced and reserved through `@tropicalhub/kit-ai` (pricing table, provider, cost ledger, tool loop).
- **Signals** (a reply, a webhook) are logged once per key and can only send the run back, never skip a stage or an approval.
- **Stores:** memory, and Postgres in `@tropicalhub/kit-workflow/postgres` (optimistic concurrency, immutable at the database).
- **Background:** `@tropicalhub/kit-workflow/queue` runs one job per step on `@tropicalhub/kit-queue`.
- **Conformance:** `runEventStoreConformance` and `runWorkflowConformance` in `@tropicalhub/kit-workflow/testing`.

Full guide for people and agents: [AGENTS.md](./AGENTS.md). Runnable example: `examples/approval-flow.ts`.
