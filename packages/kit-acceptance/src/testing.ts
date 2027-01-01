// The rules every decision store must keep, in suites a consumer runs against its own store. There is one for each level of
// the interface: decisions (memory, Postgres and HubSpot), history (the same three) and versions (memory and Postgres).

import { describe, expect, test } from "bun:test";

import type { AcceptanceDecisionKind } from "./decision.ts";
import type {
  AcceptanceDecisionStore,
  AcceptanceHistoryStore,
  AcceptanceStoreTarget,
  AcceptanceVersionedStore,
} from "./store.ts";
import { AcceptanceConflictCode, AcceptanceConflictError } from "./version.ts";

export interface AcceptanceStoreConformanceHarness<
  Store extends AcceptanceDecisionStore = AcceptanceDecisionStore,
> {
  store: Store;
  /** Creates a fresh destination record and returns its id: a HubSpot record, or the id itself in memory. */
  prepareRecord(): Promise<string> | string;
}

export interface AcceptanceStoreConformanceSetup<
  Store extends AcceptanceDecisionStore = AcceptanceDecisionStore,
> {
  /** A fresh store and destination for one test, with a clock the test moves. */
  (options: {
    now: () => Date;
  }): AcceptanceStoreConformanceHarness<Store> | Promise<AcceptanceStoreConformanceHarness<Store>>;
}

function scenarioOf<Store extends AcceptanceDecisionStore>(
  setup: AcceptanceStoreConformanceSetup<Store>,
) {
  return async () => {
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 0, 1) + ++tick * 1000);
    const harness = await setup({ now });
    return { store: harness.store, prepareRecord: harness.prepareRecord };
  };
}

/**
 * Runs the store rules against an implementation: empty, record and read, latest wins, packages and records isolated.
 * `skip` leaves the suite out, for a store whose server is not there.
 */
export function runAcceptanceStoreConformance(
  name: string,
  setup: AcceptanceStoreConformanceSetup,
  skip = false,
): void {
  describe.skipIf(skip)(`acceptance store conformance: ${name}`, () => {
    const scenario = scenarioOf(setup);

    test("latest is null before the first answer", async () => {
      const { store, prepareRecord } = await scenario();
      const recordId = await prepareRecord();
      expect(await store.latest({ slug: "package-one", recordId })).toBeNull();
    });

    test("record returns the answer and latest reads it back", async () => {
      const { store, prepareRecord } = await scenario();
      const target = { slug: "package-one", recordId: await prepareRecord() };
      const recorded = await store.record({
        ...target,
        decision: "approved",
        reviewer: "Ada Lovelace",
        comment: "Values match the sample.",
        version: "1.2.3",
        commit: "abc1234",
      });
      expect(recorded).toMatchObject({
        decision: "approved",
        reviewer: "Ada Lovelace",
        comment: "Values match the sample.",
        version: "1.2.3",
        commit: "abc1234",
      });
      expect(Number.isNaN(Date.parse(recorded.recordedAt))).toBe(false);
      expect(await store.latest(target)).toEqual(recorded);
    });

    test("the latest answer wins and keeps the reason for changes", async () => {
      const { store, prepareRecord } = await scenario();
      const target = { slug: "package-one", recordId: await prepareRecord() };
      await store.record({
        ...target,
        decision: "approved",
        reviewer: "Ada Lovelace",
        comment: "",
      });
      const second = await store.record({
        ...target,
        decision: "changes_requested",
        reviewer: "Grace Hopper",
        comment: "Fix the tax column on line 2.",
      });
      expect(await store.latest(target)).toEqual(second);
      const latest = await store.latest(target);
      expect(latest?.decision).toBe("changes_requested");
      expect(latest?.comment).toBe("Fix the tax column on line 2.");
    });

    test("answers are isolated by package and by record", async () => {
      const { store, prepareRecord } = await scenario();
      const first = { slug: "package-one", recordId: await prepareRecord() };
      const otherPackage = { slug: "package-two", recordId: first.recordId };
      const otherRecord = { slug: "package-one", recordId: await prepareRecord() };
      await store.record({
        ...first,
        decision: "approved",
        reviewer: "Ada Lovelace",
        comment: "",
      });
      await store.record({
        ...otherPackage,
        decision: "changes_requested",
        reviewer: "Grace Hopper",
        comment: "The other package needs a fix.",
      });
      expect((await store.latest(first))?.decision).toBe("approved");
      expect((await store.latest(otherPackage))?.decision).toBe("changes_requested");
      expect(await store.latest(otherRecord)).toBeNull();
    });
  });
}

const answer = (decision: AcceptanceDecisionKind, reviewer: string) => ({
  decision,
  reviewer,
  comment: decision === "approved" ? "" : "Fix the tax column on line 2.",
});

/** The rules of `runAcceptanceStoreConformance`, then those of a store that keeps every answer. */
export function runAcceptanceHistoryConformance(
  name: string,
  setup: AcceptanceStoreConformanceSetup<AcceptanceHistoryStore>,
  skip = false,
): void {
  runAcceptanceStoreConformance(name, setup, skip);
  describe.skipIf(skip)(`acceptance history conformance: ${name}`, () => {
    const scenario = scenarioOf(setup);

    test("history is empty before the first answer", async () => {
      const { store, prepareRecord } = await scenario();
      const recordId = await prepareRecord();
      expect(await store.history({ slug: "package-one", recordId })).toEqual([]);
    });

    test("history keeps every answer, oldest first, with who, when and for which version", async () => {
      const { store, prepareRecord } = await scenario();
      const target = { slug: "package-one", recordId: await prepareRecord() };
      const first = await store.record({
        ...target,
        ...answer("changes_requested", "Grace Hopper"),
        version: "1.0.0",
      });
      const second = await store.record({
        ...target,
        ...answer("approved", "Ada Lovelace"),
        version: "1.1.0",
        commit: "abc1234",
      });
      expect(await store.history(target)).toEqual([first, second]);
      expect(await store.latest(target)).toEqual(second);
    });

    test("history is isolated by package and by record", async () => {
      const { store, prepareRecord } = await scenario();
      const first = { slug: "package-one", recordId: await prepareRecord() };
      const otherPackage = { slug: "package-two", recordId: first.recordId };
      const otherRecord = { slug: "package-one", recordId: await prepareRecord() };
      const recorded = await store.record({ ...first, ...answer("approved", "Ada Lovelace") });
      expect(await store.history(first)).toEqual([recorded]);
      expect(await store.history(otherPackage)).toEqual([]);
      expect(await store.history(otherRecord)).toEqual([]);
    });
  });
}

/** Rounds of each race: enough to meet both orders of arrival on a real server. */
const RACE_ROUNDS = 8;

/**
 * The rules of `runAcceptanceHistoryConformance`, then those that bind an answer to a published version, including what
 * two answers at once and an answer to a version just replaced come to.
 */
export function runAcceptanceVersionedConformance(
  name: string,
  setup: AcceptanceStoreConformanceSetup<AcceptanceVersionedStore>,
  skip = false,
): void {
  runAcceptanceHistoryConformance(name, setup, skip);
  describe.skipIf(skip)(`acceptance version conformance: ${name}`, () => {
    const scenario = scenarioOf(setup);

    async function published(version = "1.0.0", commit?: string) {
      const { store, prepareRecord } = await scenario();
      const target = { slug: "package-one", recordId: await prepareRecord() };
      await store.publish(target, { version, ...(commit === undefined ? {} : { commit }) });
      return { store, prepareRecord, target };
    }

    async function refusal(attempt: Promise<unknown>): Promise<AcceptanceConflictError> {
      try {
        await attempt;
      } catch (error) {
        expect(error).toBeInstanceOf(AcceptanceConflictError);
        return error as AcceptanceConflictError;
      }
      throw new Error("expected AcceptanceConflictError");
    }

    const approve = (target: AcceptanceStoreTarget, version: string) => ({
      ...target,
      ...answer("approved", "Ada Lovelace"),
      version,
    });
    const askChanges = (target: AcceptanceStoreTarget, version: string) => ({
      ...target,
      ...answer("changes_requested", "Grace Hopper"),
      version,
    });

    test("nothing is approved before a version is published", async () => {
      const { store, prepareRecord } = await scenario();
      const target = { slug: "package-one", recordId: await prepareRecord() };
      const pending = { status: "pending", published: null, answer: null } as const;
      expect(await store.review(target)).toEqual({ ...pending, answers: 0 });
      const recorded = await store.record(approve(target, "1.0.0"));
      expect(await store.latest(target)).toEqual(recorded);
      expect(await store.review(target)).toEqual({ ...pending, answers: 1 });
    });

    test("an answer for the published version decides the review", async () => {
      const { store, target } = await published("1.0.0", "abc1234");
      const before = await store.review(target);
      expect(before).toMatchObject({
        status: "pending",
        published: { version: "1.0.0", commit: "abc1234" },
        answer: null,
        answers: 0,
      });
      expect(Number.isNaN(Date.parse(before.published?.publishedAt ?? ""))).toBe(false);
      const recorded = await store.record({ ...approve(target, "1.0.0"), commit: "abc1234" });
      expect(await store.review(target)).toEqual({
        status: "approved",
        published: before.published,
        answer: recorded,
        answers: 1,
      });
      expect(await store.latest(target)).toEqual(recorded);
    });

    test("a new version drops the approval and keeps it in the history", async () => {
      const { store, target } = await published("1.0.0");
      const recorded = await store.record(approve(target, "1.0.0"));
      const review = await store.publish(target, { version: "1.1.0" });
      expect(review).toMatchObject({ status: "pending", answer: null, answers: 1 });
      expect(await store.review(target)).toEqual(review);
      expect(await store.latest(target)).toBeNull();
      expect(await store.history(target)).toEqual([recorded]);
    });

    test("a new commit of the same version is a new delivery", async () => {
      const { store, target } = await published("1.0.0", "abc1234");
      await store.record({ ...approve(target, "1.0.0"), commit: "abc1234" });
      const review = await store.publish(target, { version: "1.0.0", commit: "def5678" });
      expect(review.status).toBe("pending");
    });

    test("publishing the same version again keeps the approval", async () => {
      const { store, target } = await published("1.0.0", "abc1234");
      await store.record({ ...approve(target, "1.0.0"), commit: "abc1234" });
      const before = await store.review(target);
      expect(await store.publish(target, { version: " 1.0.0 ", commit: "abc1234" })).toEqual(
        before,
      );
    });

    test("going back to an earlier version does not bring its approval back", async () => {
      const { store, target } = await published("1.0.0");
      await store.record(approve(target, "1.0.0"));
      await store.publish(target, { version: "1.1.0" });
      const review = await store.publish(target, { version: "1.0.0" });
      expect(review).toMatchObject({ status: "pending", answer: null, answers: 1 });
    });

    test("an answer to a replaced version is refused and nothing is recorded", async () => {
      const { store, target } = await published("1.0.0");
      await store.publish(target, { version: "1.1.0" });
      for (const input of [approve(target, "1.0.0"), askChanges(target, "1.0.0")]) {
        const error = await refusal(store.record(input));
        expect(error.code).toBe(AcceptanceConflictCode.VersionChanged);
        expect(error.review.published?.version).toBe("1.1.0");
      }
      expect(await store.history(target)).toEqual([]);
      expect((await store.review(target)).answers).toBe(0);
    });

    test("an answer names the version, and the commit when the publication has one", async () => {
      const { store, target } = await published("1.0.0", "abc1234");
      const nameless = { ...target, ...answer("approved", "Ada Lovelace") };
      for (const input of [
        nameless,
        approve(target, "1.0.0"),
        { ...approve(target, "1.0.0"), commit: "def5678" },
      ]) {
        expect((await refusal(store.record(input))).code).toBe(
          AcceptanceConflictCode.VersionChanged,
        );
      }
      await store.publish(target, { version: "2.0.0" });
      await store.record({ ...approve(target, "2.0.0"), commit: "def5678" });
      expect((await store.review(target)).status).toBe("approved");
    });

    test("a publication needs a version", async () => {
      const { store, prepareRecord } = await scenario();
      const target = { slug: "package-one", recordId: await prepareRecord() };
      await expect(store.publish(target, { version: "  " })).rejects.toThrow("version");
      expect((await store.review(target)).published).toBeNull();
    });

    test("a request for changes can always follow an approval", async () => {
      const { store, target } = await published("1.0.0");
      await store.record(approve(target, "1.0.0"));
      const asked = await store.record(askChanges(target, "1.0.0"));
      expect(await store.review(target)).toMatchObject({
        status: "changes_requested",
        answer: asked,
        answers: 2,
      });
    });

    test("an approval does not override a request for changes the reviewer did not see", async () => {
      const { store, target } = await published("1.0.0");
      await store.record(askChanges(target, "1.0.0"));
      for (const input of [
        approve(target, "1.0.0"),
        { ...approve(target, "1.0.0"), seenAnswers: 0 },
      ]) {
        const error = await refusal(store.record(input));
        expect(error.code).toBe(AcceptanceConflictCode.ChangesRequestedUnseen);
        expect(error.review.status).toBe("changes_requested");
      }
      expect(await store.history(target)).toHaveLength(1);
      const { answers } = await store.review(target);
      await store.record({ ...approve(target, "1.0.0"), seenAnswers: answers });
      expect((await store.review(target)).status).toBe("approved");
    });

    test("a request for changes on a replaced version does not hold back the next one", async () => {
      const { store, target } = await published("1.0.0");
      await store.record(askChanges(target, "1.0.0"));
      await store.publish(target, { version: "1.1.0" });
      await store.record(approve(target, "1.1.0"));
      expect((await store.review(target)).status).toBe("approved");
    });

    test("approving and asking for changes at once leaves the changes, in either order", async () => {
      const { store, prepareRecord } = await scenario();
      for (let round = 0; round < RACE_ROUNDS; round += 1) {
        const target = { slug: "package-one", recordId: await prepareRecord() };
        await store.publish(target, { version: "1.0.0" });
        const calls = [
          () => store.record({ ...approve(target, "1.0.0"), seenAnswers: 0 }),
          () => store.record({ ...askChanges(target, "1.0.0"), seenAnswers: 0 }),
        ];
        if (round % 2) calls.reverse();
        const results = await Promise.allSettled(calls.map((call) => call()));
        expect((await store.review(target)).status).toBe("changes_requested");
        const refused = results.flatMap((result) =>
          result.status === "rejected" ? [result.reason as AcceptanceConflictError] : [],
        );
        expect(refused.map((error) => error.code)).toEqual(
          refused.length ? [AcceptanceConflictCode.ChangesRequestedUnseen] : [],
        );
        expect(await store.history(target)).toHaveLength(2 - refused.length);
      }
    });

    test("answers given at once are all kept and counted once", async () => {
      const { store, target } = await published("1.0.0");
      await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          store.record({ ...approve(target, "1.0.0"), reviewer: `Reviewer ${index}` }),
        ),
      );
      const history = await store.history(target);
      expect(new Set(history.map((entry) => entry.reviewer)).size).toBe(6);
      expect(await store.review(target)).toMatchObject({ status: "approved", answers: 6 });
    });

    test("an approval racing a new version never approves the new version", async () => {
      const { store, prepareRecord } = await scenario();
      for (let round = 0; round < RACE_ROUNDS; round += 1) {
        const target = { slug: "package-one", recordId: await prepareRecord() };
        await store.publish(target, { version: "1.0.0" });
        const calls = [
          () => store.record(approve(target, "1.0.0")),
          () => store.publish(target, { version: "1.1.0" }),
        ];
        if (round % 2) calls.reverse();
        const results = await Promise.allSettled(calls.map((call) => call()));
        expect(await store.review(target)).toMatchObject({ status: "pending", answer: null });
        expect(await store.latest(target)).toBeNull();
        const refused = results.filter((result) => result.status === "rejected").length;
        expect(await store.history(target)).toHaveLength(1 - refused);
      }
    });
  });
}
