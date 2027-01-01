# Test-driven development

Work in short red → green → refactor cycles: write one behavior as a test, watch it fail, implement, and only then tidy the code you touched. Read the project's glossary and ADRs, if they exist, whatever the file names, so the test uses the domain terms.

## Decide whether the test is justified

Write a test only when the change creates or alters a rule that users or callers will rely on from now on. A test exists to catch a realistic regression of that rule; coverage alone is not a reason. If the change creates no such rule, say so in one line and implement without the cycle.

The test describes what the system does. Do not write a test that asserts the absence of a feature, route, option, or default. A promised rejection or default is behavior: test the result (the endpoint returns 401 without a credential, or the destructive action starts disabled). When removing behavior, delete the tests that covered it, find who still calls it, and run what is left; the remaining suite only covers what it already tested, so check the callers that stayed.

Do not write tests while sketching a design, screen, or idea. Write them when the behavior is agreed and you are going to build it.

## Choose the test

Before writing, name the requirement that defines the expected result, the initial conditions, and the realistic failure the test must catch.

- Test through the interface that owns the behavior (public API or internal module). Prefer interfaces that already exist and the test convention next to the code.
- Use real collaborators when their behavior is part of what the test asserts. Replace a dependency only to control time, randomness, or failure, or when it is outside the assertion. The "Evidence" section says what counts as proof and when a double will do.
- Cover the critical path and complex logic. Do not cover every edge case.
- Do not expose private state or create a public method, wrapper, or configuration just to make the test easier. If the interface itself is in question, treat its design as a task of its own.

## Cycle

Features and fixes follow the same cycle. For a bug, the first test reproduces the reported failure through the narrowest interface that owns the behavior, following the test convention next to that code.

1. Pick the smallest observable behavior.
2. Write a focused test for it.
3. Run it before changing production code and confirm that it fails because the behavior is missing. If it fails because of a setup or test error, fix the test first. If it passes, check whether the behavior already exists; if it does, report that instead of changing production; if the test did not see the behavior, fix the test.
4. Make the simplest change, at production quality, that makes it pass. Do not anticipate the next test.
5. Run it and confirm that it passes.
6. Refactor the touched code if ownership or cohesion got worse, and run again.
7. Choose the next behavior with what you learned. Do not write all the tests up front.

Intermittent bug: the regression test is deterministic and you say what it locks down. If the bug belongs to a larger class, fix the reported case first and only then look at its siblings.

## Keep the expectation honest

Change the expected result only when the requirement changed, the test was wrong against the requirement, or an interface change keeps the same protected behavior. Say why. The implementation's new output is never a reason to change the expectation.

These moves turn red into green without fixing the behavior. Do not use them:

- updating an assertion, snapshot, or fixture to match the new output
- seeding in setup a state that the real flow does not guarantee (flag, backfill, initialized data)
- mocking the logic or integration that the test claims to check
- accepting an error as success, or testing only the polite rejection when the requirement is the path that works
- skipping the test, marking it as an expected failure, or removing it from the run
- computing the expected value with the same logic as the production code

If a valid red test needs a domain decision, a missing prerequisite, or work outside the scope, leave the test red, keep what has been done, and report the blocker and that the work is not finished. A request only to reproduce the bug ends with the red test and does not authorize fixing production.

## When a failing test is impractical

Do not build large test infrastructure, a slow E2E test, or an elaborate mock just to satisfy the cycle. Before implementing, explain the limit and choose another check that shows the behavior missing and then present (script, command, browser flow, log). If nothing can be run, report the gap.

A test written after the implementation still protects against regression, but it is not evidence of test-first work. If you ran it against the old code to show that it would fail, say that is what you did.

## Validation

In each cycle, run the focused test and the neighbors of the change. Run a wider check when a shared contract or a repository rule calls for it, and the repository's mandatory checks once at the end. Confirm that the tests you rely on actually ran. A command that passed because it skipped them proves nothing.

## Final answer

- the test or check that failed before the change, and how it failed, or the sentence explaining why there is no test
- the run that passed afterward, or the test that still fails and the blocker
- the other checks, with their results
- if the earlier failure could not be proven, why, and which check took its place

## Evidence

A test proves only what it observes. Choose the observation and the doubles according to the contract under test.

### Evidence for common contracts

| Contract | Useful evidence | Insufficient substitute |
| --- | --- | --- |
| A created user can be read back | Create and read through the supported interface | A row in the database, without exercising the read |
| A write persists the required record | Inspect the real test database by the new record's identity | A mocked database method was called |
| Failing work rolls back atomically | Observe the database state after the rollback | A rollback helper was invoked |
| A duplicate submission triggers a single payment request | Observe the requests at the payment boundary | A private deduplication helper ran N times |
| An internal policy guarantees a domain invariant | Exercise that policy's interface with a case that violates the invariant | Asserting private fields or the helper sequence |
| Existing records stay valid after an upgrade | Run the operation on representative existing data and observe the result | Initializing the new state in setup when the upgrade does not guarantee it |
| A deployed capability is available | Exercise the chosen configuration and the required result | Only checking that missing configuration produces a polite error |

### Databases

Use a real test database when the assertion is about persistence, a query, a schema constraint, or a transaction. If the promise is committed state that another consumer sees, observe it after the commit through an independent connection or the consumer's real path. A database double still tests the caller (recovering from a reported storage failure), but does not prove the real storage path.

### Doubles

A stub, fake, or mock works when it:

- controls time, randomness, latency, or a failure that is hard to reproduce
- replaces a dependency outside the assertion, to exercise the caller's logic
- records an interaction that is the promised behavior (the payload sent, or the absence of a duplicate effect)

The double has to behave like the real dependency where that matters, including failure and asynchrony. A response the real dependency does not produce is misleading.

Assert a call, count, or order only when the contract promises that interaction. Asserting that a private helper ran N times freezes the structure without proving the result.

Use the interfaces and injection points that already exist. An internal seam is fine when it exposes a real contract to tests without exposing implementation detail to the application's callers.

### What a double does not prove

A test with a double proves behavior under that model of the dependency. It does not prove real integration, serialization, database semantics, or a remote service. If the requirement depends on those, add a focused integration or contract test. Do not add a broad suite by default.
