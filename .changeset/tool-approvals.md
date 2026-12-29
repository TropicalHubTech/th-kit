---
"@tropicalhub/kit-ai": minor
"@tropicalhub/kit-tools": minor
"@tropicalhub/kit-mcp": minor
"@tropicalhub/kit-eval": patch
---

Tools can declare `approve` (`true`, `false` or a predicate over the validated input and context). `kit-ai` pauses before any tool of that step runs and returns `approval_required` with pending approvals and a JSON-serializable `resume`; `resumeAnswer` continues with approve, edit or deny decisions without repeating a paid call or charging twice, and settles only what each attempt spent. `kit-tools` exports `needsApproval` and validates `approve` at boot. `kit-mcp` refuses at boot a registry with an approval-gated tool because MCP has no approval step. `kit-eval` replay reports the loop reason when it stops for approval.
