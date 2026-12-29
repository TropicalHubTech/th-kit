---
"@tropicalhub/kit-ai": minor
---

Added subagents and fan-out: `runSubagents` runs specialist assistants side by side with a shared timeout, optional shared budget ledger (`createBudgetLedger`) and partial results; `createSubagentTool` exposes an assistant as a validated tool; failures throw `SubagentError`.
