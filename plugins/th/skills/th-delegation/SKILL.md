---
name: th-delegation
description: >-
  How to delegate to subagents at Tropical Hub: when to delegate, which agent to use (executor, scout, designer, judge, refuter, risk-reviewer, qa-explorer), model and effort, briefing, designer briefing and review, review with findings by severity, QA of a portal or large flow and the case, captured, verdict matrix. Use when opening or briefing a subagent, when receiving its summary, when asking for a review or QA.
---

# Delegating to subagents

## When and who

- **Delegate when it pays off.** Each subagent rebuilds the context and returns a report that the session rereads. Delegate large, independent work that benefits from running in parallel (unrelated modules, broad investigation across many files); what the session can finish in a few calls, it does itself. If one subagent is enough, open only one. Independent ones go out together, in the background, each with its own files; say right away what was delegated. The session integrates (diff, gates, commit) and does not redo what the subagent already delivered.
- Do not open an agent for something that depends on another one's result. `Workflow` only on explicit request. Available memory limits how many (`th-session-hygiene`).
- `executor`: code that is not design. `scout`: reading, logs, sweeps, fact checking; returns a summary with only what answers the briefing. `designer`: visual only. `judge`: beauty and performance of what is finished (`th-judgment`), never by who built it. `refuter`: routine review. `risk-reviewer`: security, concurrency, migration, state machine, public API, money. `qa-explorer`: portal or large flow.
- **Raw output does not enter the main session:** sweeping a repository, reading a large file, log, transcript or long search goes to the `scout`. The `executor` is not a scout. A targeted read that fits in one call stays in the session, trimmed (`offset`/`limit`, `head`, count, `jq`).
- **Model and effort:** Opus only for design and for the `judge`; `scout` on Haiku, with effort `low`; everything else on Sonnet; Opus and Sonnet at `high`. Never pass `model: "opus"` to `general-purpose` or `refuter`: `general-purpose` stays on Sonnet, and pinned reasoning is the `executor`. A more demanding review calls for a more careful briefing, not more model. A fork follows the session's model: do not use a fork for research. The model name on the agent is a suggestion: without the slug, use the equivalent family.

## Briefing

One subagent per deliverable, under 100K tokens, saying what is already done. Write from the receiver's point of view: what it has no way of knowing, what it needs in order to act and what it would infer wrong. Pass along documents (if any), the task list and the English naming rule (identifier, field, file, test in English; Portuguese only in screen text). Deliberation that does not change the task stays out. Tell it to fix what it finds within scope and to shut down what it started.

## Designer

The only one on Opus, visual only, and it does not see the conversation. The briefing includes: worktree and branch; only UI, CSS, test and copy files; the goal in the user's words; the behavior; the information the screen shows or collects, in words; the constraints (`data-testid`, test texts, accessibility, what to reuse); what the logic delivers in each state (waiting, errors, quantity, real data size).

**It decides the structure:** do not dictate components, props or flow when that is design. API data is fact; the data wiring adapts to what it defined. Adjustments go back to it through `SendMessage`.

When you receive the summary, check the table `case | captured | verdict`. Missing loading, error, full list, huge name or newly added item? Send it back. Open 2 or 3 screenshots of the riskiest cases yourself before integrating. Require desktop and phone, `prefers-reduced-motion`, formatting, typecheck, related specs and no commit. A verdict other than ok goes back to the designer, not to the user.

## Review

After the `executor`, a routine change goes through the `refuter`, which opens whatever calls the changed code; a risky change goes through the `risk-reviewer`. In the answer to the user, list each finding (blocker, must-fix, should-fix, nice), what it was and how it was fixed or why it was left out; do not sum it up as "zero must-fix". Do not create `docs/refutador.md`: the result goes in the PR. The next round reviews only the diff of the fixes.

Performance and beauty judgment before finishing a feature or fix: `th-judgment`. On a small change, it goes in the same pass as the `refuter`.

## QA

Portal or large flow, before notifying the client: `qa-explorer`, which only tests, with accounts for each profile, the spec and the history of returns. Fix what it points out and run it again.

## Flaws you find

Every briefing says to fix whatever is a defect within scope. The summary comes with the matrix `case | captured | verdict`; a verdict other than ok goes back to the subagent.
