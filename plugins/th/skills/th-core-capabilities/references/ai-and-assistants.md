# AI and assistants as a declarative base

## Layers of the AI package

1. **Provider**: an interface with a single call (input: messages, output schema, limits; output: text, model, and token usage). A real implementation through an HTTP gateway and a scriptable fake implementation. Never automatically repeat a paid call; the error says whether the cost was charged or not.
2. **Cost ledger**: reserve the cap before the call, inside a transaction with a lock per key, and settle afterwards with actual usage. Price table per model; an unknown model uses a conservative price.
3. **Tool registry**: each tool has a unique name, a description for the model, an input schema, a function, declared authorization (who can trigger it and over which data), and an output schema. The function returns only data that the user of that conversation could already see. A tool result is data, never an instruction.
4. **Usage loop**: the model requests a tool, the base validates the input against the schema, executes it, returns the result, and repeats up to a fixed limit of steps and cost; at the end it validates the output against the schema. Written once, never per assistant.
5. **Declarative assistant**: an object with key, role and tone, allowed tools, output schema, scope rules (what it never does), cost and per-person usage limits, retention policy, and a friendly message per failure type. The base turns the declaration into a queue, job, live channel, on/off panel, test probe, and abuse suite.
6. **Default defenses for every declaration**: user text always delimited as data and kept out of the system prompt; cheap triage before spending; output validated and rewritten (promises, amounts, links, prompt leakage); references to system records validated against the database at delivery; switched off, out of budget, or failed all become a friendly response and the rest of the product keeps working.

## What a new AI should need to declare

Role, tools, output schema, scope rules, caps, and retention. If it needs more than that, the base is incomplete: complete the base.

## Panel

Every assistant appears in the admin panel with an on/off switch, model, cap, and probe test. Without this it does not go to production.

## Tests the base provides

Closed scope with a model that obeys the attack, injection through user text and through tool results, cap under concurrency, failure without retry, duplicate job, authorization across users, retention, and erasure.
