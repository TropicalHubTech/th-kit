---
"@tropicalhub/kit-workflow": patch
---

Fixed: the cost an agent stage reserves in the ledger counted only the texts of the first call, not the answer's schema nor the tool definitions, which providers charge as part of the prompt. With large tools the ledger held less than the stage could cost and a ceiling could be passed. Reservations grow by that amount: a ceiling with room for only a few calls may refuse a little earlier.
