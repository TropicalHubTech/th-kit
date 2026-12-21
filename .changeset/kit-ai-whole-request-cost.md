---
"@tropicalhub/kit-ai": patch
---

The cost reserved for an answer, and the cost of a call whose usage was not reported or that may have been charged before failing, now count the answer's schema, the tool definitions and the tool inputs, which providers charge as part of the prompt. Before, only the texts counted, so with large tools the ledger held less than the calls could cost and a ceiling could be passed. Reservations grow by that amount: a ceiling with room for only a few answers may refuse a little earlier. `budgetMicros` of `runToolLoop` is compared as before.
