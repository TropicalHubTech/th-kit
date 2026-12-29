// The rules every decision store must keep, in a suite a consumer runs against its own store. The memory store and the
// HubSpot store both pass it.

import { describe, expect, test } from "bun:test";

import type { AcceptanceDecisionStore } from "./store.ts";

export interface AcceptanceStoreConformanceHarness {
  store: AcceptanceDecisionStore;
  /** Creates a fresh destination record and returns its id: a HubSpot ticket, or the id itself in memory. */
  prepareRecord(): Promise<string> | string;
}

export interface AcceptanceStoreConformanceSetup {
  /** A fresh store and destination for one test, with a clock the test moves. */
  (options: {
    now: () => Date;
  }): AcceptanceStoreConformanceHarness | Promise<AcceptanceStoreConformanceHarness>;
}

/** Runs the store rules against an implementation: empty, record and read, latest wins, packages and records isolated. */
export function runAcceptanceStoreConformance(
  name: string,
  setup: AcceptanceStoreConformanceSetup,
): void {
  describe(`acceptance store conformance: ${name}`, () => {
    async function scenario() {
      let tick = 0;
      const now = () => new Date(Date.UTC(2026, 0, 1) + ++tick * 1000);
      const harness = await setup({ now });
      return { store: harness.store, prepareRecord: harness.prepareRecord };
    }

    test("latest is null before the first answer", async () => {
      const { store, prepareRecord } = await scenario();
      const recordId = await prepareRecord();
      expect(await store.latest({ ticket: "package-one", recordId })).toBeNull();
    });

    test("record returns the answer and latest reads it back", async () => {
      const { store, prepareRecord } = await scenario();
      const target = { ticket: "package-one", recordId: await prepareRecord() };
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
      const target = { ticket: "package-one", recordId: await prepareRecord() };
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
      const first = { ticket: "package-one", recordId: await prepareRecord() };
      const otherPackage = { ticket: "package-two", recordId: first.recordId };
      const otherRecord = { ticket: "package-one", recordId: await prepareRecord() };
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
