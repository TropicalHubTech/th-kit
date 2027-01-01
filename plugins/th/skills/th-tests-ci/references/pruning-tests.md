# Prune tests that do not guard behavior

Prune every test that does not guard behavior.

## 1. Find out what each test depends on

Keep a test only if it depends on the intended behavior: it changes only when that behavior changes and fails only when it regresses.

If another test already guards the same behavior, prune the copy.

Prune tests that depend on:

**The past:** it guards code that no longer exists, so it has no reason of its own to change.

For example:

- The feature was removed and the test asserts that it is not there. Removed code does not change, so the test catches no regression.
- A module moved and the test asserts that it is gone from the old path.

**Nothing:** no change in the code can make it fail.

For example:

- It tests the browser: a `<button>` renders, or a click fires. The browser is already tested.
- It mocks the unit under test and asserts what the mock returns.
- It asserts what the type system already guarantees.

**The implementation:** it changes whenever the code changes, even when the behavior did not.

For example:

- The expected value comes from the same logic as the code, so a wrong result still passes.
- It asserts private state, internal call order, or which helper ran.

## 2. Prune

- Delete every test that is not anchored in the intended behavior.
- If it also covers behavior that something depends on, rewrite it against that behavior.
- Delete production code that existed only for the removed tests.

## What done looks like

- Every remaining test is anchored in the intended behavior.
- Each one would fail on a regression, and only on a regression.
- No test asserts code that no longer exists.
- No pair of tests guards the same behavior.
- No production code exists only for tests.

## Example

```diff
--- a/pricing.test.ts
+++ b/pricing.test.ts
@@ rewritten: the expected value repeated the code's logic @@
 test("applies the discount", () => {
-  const price = 100;
-  expect(applyDiscount(price, 0.2)).toBe(price - price * 0.2);
+  expect(applyDiscount(100, 0.2)).toBe(80);
 });
--- a/cart.test.ts
+++ b/cart.test.ts
@@ rewritten against what callers see: it asserted private state @@
 test("adds an item to the cart", () => {
   const cart = new Cart();
   cart.add(book);
-  expect(cart._items.length).toBe(1);
+  expect(cart.total()).toBe(book.price);
 });
@@ deleted: checkout.test.ts already guards the same total @@
-test("total includes tax", () => {
-  expect(cartTotal([book], { tax: 0.1 })).toBe(11);
-});
--- a/export.test.ts
+++ b/export.test.ts
@@ deleted: it guards code that no longer exists @@
-test("legacy exporter is gone", () => {
-  expect(existsSync("src/export/legacy.ts")).toBe(false);
-});
--- a/session.test.ts
+++ b/session.test.ts
@@ deleted, with the production code that only existed for it @@
-test("clears the cache", () => {
-  _resetCacheForTests();
-  expect(_getCacheSize()).toBe(0);
-});
--- a/session.ts
+++ b/session.ts
@@ @@
-export function _resetCacheForTests() { cache.clear(); }
-export function _getCacheSize() { return cache.size; }
```

## Local rules

- This reference complements `references/test-quality.md` (judges and recommends) and `references/tdd.md` (decides and writes); it does not replace them. Unclear test: judge it with the quality audit first.
- List before deleting: file, category (past, nothing, implementation, duplicate), and the reason in one line. Delete only after the list. In an autonomous run, delete the clear cases and report the rest as "mantido, dúvida" (kept, in doubt).
- Run the affected suite before and after each batch. Do not prune a test that was already red to hide the failure: fix the code or report it.
- Never weaken a red test whose contract is valid. Deleting production code that existed only for the removed test requires showing the caller search (nobody else uses it).
- Keep the project's test rules (names in English, no new test for a visual-only change).
