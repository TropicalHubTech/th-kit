---
name: th-tests-ci
description: >-
  Tropical Hub rules for tests, verification, and CI: only tests that protect a rule, TDD when a change creates one, suite audit and pruning, never tests of absence, text, or layout, never flaky tests, verification with evidence before claiming done, CI shards sized by real cost, GitHub Actions cost, cheaper runners (Blacksmith), E2E mocks without global state, and fixes that a fast runner exposes. Use when writing, changing, or pruning a test, before a commit or PR, when validating a change, when optimizing CI time or cost, or when touching a CI workflow, runner, Playwright, or Vitest. Also triggers on requests in Portuguese such as "escreve um teste", "limpa os testes", "confere se está pronto", "o CI está lento".
---

## Tests: only those that protect a rule

A test is worth something only if it **fails on a realistic regression of something users or callers rely on**. Coverage and count do not matter.

- **Write a test only when the change creates or alters a rule** that someone will rely on from now on. Otherwise, say "sem teste" (no test) in one line and implement.
- **Never test absence** (a removed button, route, option, or menu), nor text, copy, style, layout, navigation, or configuration without a compatibility promise. Exception: a promised absence (an endpoint refuses requests without login, a destructive action starts disabled), tested through its result.
- **Never use a performance test as a gate:** no test that fails on latency, response time, milliseconds, CPU or memory usage, or "finished in under X". The result depends on who else is using the machine (another session, another agent, the CI next door) and turns red without any code change, blocking everyone's push. Work on performance in the app itself: measure during the work, in the browser or with the profiler, and put the number in the delivery report, never in an assertion. A real-time test checks that the change reaches the other screen, with a generous wait and no time limit. If you find such a test, cut the time assertion and keep what it proves about behavior.
- **Feature removal:** delete the tests that covered it, find who still called it, and run what is left. Do not create a new test.
- **Visual-only or copy-only change:** no new test; only adjust existing tests that break because of it and that read that text or `data-testid`.
- **Real bug:** one regression test, at the narrowest level that owns the behavior (unit before E2E), that failed before the fix.
- **E2E only for a critical end-to-end flow** (money, order, integration), never to prove a screen change. Before creating an E2E test, ask yourself whether a smaller test protects the same thing.
- **Do not change an existing test's expectation just because the new output differs.** Only when the rule changed or the test was wrong, and say why. A test that no longer makes sense after the change is deleted, not "adjusted until it passes".
- When reviewing a PR (refutation, risk): a test of absence, of static text, or one that repeats the implementation is **should-fix** (cut it).

**New project (Bun monorepo, `th-bun-monorepo`):** unit and API tests with `bun test` (`bun:test`), CI install with `bun ci`, partitioning with `--shard`; Playwright remains the only browser E2E runner. The recipes with `npm ci` and Vitest in `references/ci.md` apply to legacy projects and are not migrated on their own.

## References in this skill (read before acting on the subject)

| Subject | Reference |
|---|---|
| Deciding on and writing the test first (red → green → refactor) and evidence for each contract | `references/tdd.md` (the evidence is at the end of the same file) |
| Judging whether the suite catches real regressions; keep, fix, or cut | `references/test-quality.md` |
| Batch pruning of tests that do not guard behavior | `references/pruning-tests.md` |
| Verifying the change before claiming it is done (commands, QA, report) | `references/verification.md` |
| CI: cost-based shards, Blacksmith and runners, Actions cost, E2E mocks, flake-free E2E | `references/ci.md` |

**Pruning on your own initiative:** when removing a feature (sweep the tests left behind) and when the user asks to clean up or slim down the suite. List before deleting and run the suite between batches; never kill a red test with a valid contract to hide a failure.

## Verification: evidence, not assertion

Before claiming any task is done, follow `references/verification.md`. In short: discover the commands in the repository (lockfile, `scripts`, CI); run the applicable formatting, lint, typecheck, tests, and build; run the application as a QA would when there is a way; report commands and results, including what did not run and why. After three failed attempts at the same check, stop and ask for help. Do not change tests, lint, or types to make the change pass (only exception: behavior the user asked to remove).

## Never a flaky test

A test that passes and fails without a code change is worse than none. No `waitForTimeout`/sleep as synchronization (a fixed window only to prove absence, short and commented); wait for a real signal; before clicking, wait for the element to be stable; no real clock, no order between tests, no global state, no fixed port, no data left by another test; each test sets up and cleans up its own. Run with a busy CPU (`taskset -c 0`) and repeated (`--repeat-each=5`) before delivering. A test that failed with no cause in the code gets investigated; if no cause is found, remove it and document the reason.
