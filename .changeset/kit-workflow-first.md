---
"@tropicalhub/kit-workflow": minor
"@tropicalhub/kit-ai": minor
---

New `@tropicalhub/kit-workflow`: declarative agentic workflows (agent, action, gate and check stages in a fixed order), state rebuilt by a pure reducer over an append-only event log (memory and Postgres stores), human gates with typed requests and decisions (message preview, choice, critical action with a mandatory recommendation), agent outcomes (`resolved`, `needs_decision`, `blocked_external`), budgets, bounded retries ending in a person, idempotent external signals, an event subscription hook, a kit-queue adapter (one job per step) and conformance suites (`runEventStoreConformance`, `runWorkflowConformance`).

`@tropicalhub/kit-ai`: `extractJsonObject` reads the first JSON object of a model reply (code fence and prose tolerated), and `runToolLoop` takes an `onCall` callback that reports each model call with its own tokens and cost, so a log can record calls one by one.

The package ships a full README and an agent skill (`tropicalhub-kit-workflow`, installed by `th-skills`).
