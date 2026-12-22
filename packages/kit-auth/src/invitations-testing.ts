// The rules every invitation store must keep. Run it against a store of your own: `runInvitationConformance("mine", async () => ({ store }))`.
import { describe, expect, test } from "bun:test";
import { hashToken } from "./crypto.ts";
import { defineInvitations, type InvitationStore } from "./invitations.ts";

export interface InvitationConformanceSetup {
  /** A store over a clean place, or one whose rows no other test reads. */
  store: InvitationStore;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Declares the rules of the invitations against `setup`, in the file of the test that calls it. */
export function runInvitationConformance(
  name: string,
  setup: () => Promise<InvitationConformanceSetup>,
  skip = false,
) {
  const suite = skip ? describe.skip : describe;
  suite(`invitation conformance: ${name}`, () => {
    let clock = Date.UTC(2030, 0, 1);
    const harness = async (validityMs = 7 * DAY) => {
      const { store } = await setup();
      const invitations = defineInvitations({
        store,
        validityMs,
        now: () => new Date(clock),
      });
      const accountId = `account-${crypto.randomUUID()}`;
      return { store, invitations, accountId };
    };

    test("a token finds its invitation and is never kept in the clear", async () => {
      const { store, invitations, accountId } = await harness();
      const issued = await invitations.issue({ accountId, createdBy: "admin" });
      expect(issued.token).toMatch(/^[\w-]{43}$/);
      const found = await invitations.find(issued.token);
      expect(found).toMatchObject({ id: issued.id, accountId });
      expect(found?.expiresAt.getTime()).toBe(clock + 7 * DAY);
      expect(issued.expiresAt.getTime()).toBe(clock + 7 * DAY);
      expect(await store.findByTokenHash(issued.token)).toBeNull();
      expect(await store.findByTokenHash(hashToken(issued.token))).not.toBeNull();
    });

    test("an unknown or malformed token finds nothing", async () => {
      const { invitations } = await harness();
      expect(await invitations.find("not a token")).toBeNull();
      expect(await invitations.find("a".repeat(43))).toBeNull();
      expect(await invitations.find("")).toBeNull();
    });

    test("an invitation stops counting when its time is up", async () => {
      const { invitations, accountId } = await harness(HOUR);
      const issued = await invitations.issue({ accountId, createdBy: "admin" });
      clock += HOUR - 1;
      expect(await invitations.find(issued.token)).not.toBeNull();
      clock += 1;
      expect(await invitations.find(issued.token)).toBeNull();
      expect(await invitations.spend(issued.id)).toBe(false);
    });

    test("spending is for exactly one caller, even when they come together", async () => {
      const { invitations, accountId } = await harness();
      const issued = await invitations.issue({ accountId, createdBy: "admin" });
      const answers = await Promise.all(
        Array.from({ length: 8 }, () => invitations.spend(issued.id)),
      );
      expect(answers.filter(Boolean)).toHaveLength(1);
      expect(await invitations.find(issued.token)).toBeNull();
    });

    test("issuing again retires the earlier pending invitation of the account only", async () => {
      const { invitations, accountId } = await harness();
      const first = await invitations.issue({ accountId, createdBy: "admin" });
      const other = await invitations.issue({
        accountId: `${accountId}-other`,
        createdBy: "admin",
      });
      const second = await invitations.issue({ accountId, createdBy: "admin" });
      expect(await invitations.find(first.token)).toBeNull();
      expect(await invitations.spend(first.id)).toBe(false);
      expect(await invitations.find(second.token)).not.toBeNull();
      expect(await invitations.find(other.token)).not.toBeNull();
    });

    test("invitations issued at the same moment leave exactly one that opens", async () => {
      const { store, invitations, accountId } = await harness();
      // A store written before `replaceFor` existed keeps working, without this guarantee.
      if (!store.replaceFor) return;
      const issued = await Promise.all(
        Array.from({ length: 6 }, () => invitations.issue({ accountId, createdBy: "admin" })),
      );
      const found = await Promise.all(issued.map(({ token }) => invitations.find(token)));
      expect(found.filter(Boolean)).toHaveLength(1);
    });

    test("retiring an account ends its pending invitations and leaves the others", async () => {
      const { invitations, accountId } = await harness();
      const mine = await invitations.issue({ accountId, createdBy: "admin" });
      const other = await invitations.issue({
        accountId: `${accountId}-other`,
        createdBy: "admin",
      });
      await invitations.retire(accountId);
      expect(await invitations.find(mine.token)).toBeNull();
      expect(await invitations.spend(mine.id)).toBe(false);
      expect(await invitations.find(other.token)).not.toBeNull();
    });

    test("a spent invitation cannot be spent again, nor found, nor revived by issuing", async () => {
      const { invitations, accountId } = await harness();
      const issued = await invitations.issue({ accountId, createdBy: "admin" });
      expect(await invitations.spend(issued.id)).toBe(true);
      expect(await invitations.spend(issued.id)).toBe(false);
      await invitations.issue({ accountId, createdBy: "admin" });
      expect(await invitations.find(issued.token)).toBeNull();
    });

    test("purging removes only what ended long ago", async () => {
      const { store, invitations, accountId } = await harness(DAY);
      const old = await invitations.issue({ accountId, createdBy: "admin" });
      clock += 40 * DAY;
      const recent = await invitations.issue({
        accountId: `${accountId}-recent`,
        createdBy: "admin",
      });
      await invitations.purge();
      expect(await store.findByTokenHash(hashToken(old.token))).toBeNull();
      expect(await store.findByTokenHash(hashToken(recent.token))).not.toBeNull();
    });
  });
}
