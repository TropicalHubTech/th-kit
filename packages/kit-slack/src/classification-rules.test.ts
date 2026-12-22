// What a late call of the project may have done is decided by the method: a write that ran out of time may have happened and is never
// repeated blindly, a read has changed nothing. The classification is the rule; and what answers after the deadline says whether it
// worked, so a write that landed late can be undone.
import { describe, expect, test } from "bun:test";
import {
  DEDUPE_METHODS,
  DeadlineError,
  JOURNAL_METHODS,
  STATES_METHODS,
  STORE_METHODS,
  within,
} from "./deadline.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("which methods of the project change something", () => {
  test("a connection store changes with put, remove and saveCredentials, and only reads with the rest", () => {
    expect(STORE_METHODS).toEqual({
      get: "read",
      listByTeam: "read",
      listByOwner: "read",
      put: "write",
      remove: "write",
      loadCredentials: "read",
      saveCredentials: "write",
    });
  });

  test("a journal changes with everything but the read of the last frame", () => {
    expect(JOURNAL_METHODS).toEqual({
      record: "write",
      settle: "write",
      renew: "write",
      claimExpired: "write",
      release: "write",
      lastFrame: "read",
      saveLastFrame: "write",
    });
  });

  test("a state store and a dedupe store change with every method (taking a state consumes it, a claim is kept)", () => {
    expect(STATES_METHODS).toEqual({ put: "write", take: "write" });
    expect(DEDUPE_METHODS).toEqual({ claim: "write", release: "write" });
  });
});

describe("what a call says when it answers after its deadline", () => {
  test("late work that failed says false and work that worked says true, and neither escapes", async () => {
    const escaped: unknown[] = [];
    const onRejection = (reason: unknown) => void escaped.push(reason);
    process.on("unhandledRejection", onRejection);
    const failing = await within(
      () => new Promise<never>((_, reject) => setTimeout(() => reject(new Error("late")), 30)),
      5,
      "failing",
    ).catch((error: unknown) => error);
    const working = await within(
      () => new Promise<string>((resolve) => setTimeout(() => resolve("late"), 30)),
      5,
      "working",
    ).catch((error: unknown) => error);
    expect(failing).toBeInstanceOf(DeadlineError);
    expect(working).toBeInstanceOf(DeadlineError);
    expect(await (failing as DeadlineError).late).toBe(false);
    expect(await (working as DeadlineError).late).toBe(true);
    await tick(60);
    process.off("unhandledRejection", onRejection);
    expect(escaped).toEqual([]);
  });

  test("a call that was never started (the run had ended) did not work", async () => {
    const stopped = AbortSignal.abort();
    let started = false;
    const error = await within(
      async () => void (started = true),
      1000,
      "after_stop",
      "unavailable",
      stopped,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(DeadlineError);
    expect(await (error as DeadlineError).late).toBe(false);
    expect(started).toBe(false);
  });
});
