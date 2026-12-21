---
"@tropicalhub/kit-eval": patch
---

Fixed: `replayStep` compared the input of a tool call with the recorded one as text, so the same call with its fields in another order counted as `unrecordedCalls` and the tool failed in the replay. Postgres does not keep the order of the fields of a transcript, so this hit any tool with two or more arguments and made candidates look worse than they are.
