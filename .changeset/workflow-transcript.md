---
"@tropicalhub/kit-workflow": minor
"@tropicalhub/kit-ai": minor
---

A run can keep a transcript for evals. `createWorkflowEngine({ transcript: { store, scope, context?, redact?, onError? } })` records the context locked at `start`, every model call (the request as sent, the answer, tokens, cost) and every tool run (input, outcome, output) of the agent stages, in a `TranscriptStore` of its own (`createMemoryTranscriptStore`, `createPostgresTranscriptStore` with `migrateWorkflowTranscript`; append-only at the database). `readTranscript` joins it with the event log (input, stage outputs, gate decisions, cost, how the run ended) into one frozen `Transcript`; `labelTranscript` adds a later fact as a new record. A run belongs to the scope of its first write for good, secrets are masked before anything is stored (`createRedactor`), and a write that fails never fails the run. `runTranscriptStoreConformance` checks a store of your own. kit-ai: `runToolLoop` takes `onExchange` (what each model call was asked and answered, or how it failed) and `onToolRun` (each tool the model asked for, with the input it gave).
