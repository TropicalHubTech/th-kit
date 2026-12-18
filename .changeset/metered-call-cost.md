---
"@tropicalhub/kit-ai": minor
---

A provider may say what a call cost (`CompletionResult.costMicros`), and the tool loop charges that in place of the price table's price of `model`: in its totals, in `onCall` (so in a workflow's `model_called` events and run cost) and in what the cost ledger settles. A call that ran a second model inside, or read cached tokens, is no longer charged as if all of it were the model asked for.
