// The conformance suite every `AuthStore` must pass, run by the package on its memory and Postgres stores and by anyone who writes
// their own. It checks the races the store decides and then the rules of signing in built on top of it.
import { describe, expect, test } from "bun:test";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { type Auth, defineAuth, type IssuedSession } from "./auth.ts";
import type { AuthDeclaration } from "./declaration.ts";
import {
  createFakeDelivery,
  createFakeHasher,
  createMemoryAccounts,
  type FakeDelivery,
  type FakeHasher,
  type MemoryAccounts,
} from "./memory.ts";
import type { AttemptKeys, AttemptQuota, AuthStore, CodeRecord, SessionRecord } from "./types.ts";

export { createFakeAccessCodeClient, type FakeAccessCodeClient } from "./access-code-testing.ts";

export interface AuthConformanceSetup {
  /** A store to test. Every test uses its own addresses and networks, so the store may keep what earlier runs left. */
  (): Promise<{ store: AuthStore; close?: () => Promise<void> | void }>;
}

const MINUTE = 60_000;
const DAY = 86_400_000;

const newEmail = (): string => `u-${randomUUID().slice(0, 13)}@example.test`;
const newKey = (): string => randomUUID();
const newIpv4 = (): string => `10.${randomInt(0, 256)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
/** A random IPv6 `/48`, as three groups. */
const newSite = (): string =>
  `2001:${randomInt(1, 0xffff).toString(16)}:${randomInt(1, 0xffff).toString(16)}`;

const METHODS = [
  "takeAttempt",
  "forgetAttempts",
  "replaceCode",
  "findLiveCode",
  "registerCodeAttempt",
  "consumeCode",
  "insertSession",
  "findSession",
  "touchSession",
  "revokeSession",
  "revokeSessions",
  "lockAccount",
  "unlockAccount",
  "voidCodes",
  "purge",
] as const satisfies readonly (keyof AuthStore)[];

interface Harness {
  auth: Auth;
  store: AuthStore;
  directory: MemoryAccounts;
  delivery: FakeDelivery;
  hasher: FakeHasher;
  /** Every store call made by `auth`, with what it was given. */
  calls: { method: keyof AuthStore; args: unknown[] }[];
  errors: string[];
  /** Runs once, right after the named step, then is removed: how a test puts something in the middle of a sign-in. */
  after: Partial<
    Record<
      | "insertSession"
      | "findPassword"
      | "verifyPassword"
      | "hashPassword"
      | "bumpEpoch"
      | "lockAccount",
      () => Promise<void>
    >
  >;
  /** The same, right before the step: what happens while it is about to be done. */
  before: Partial<Record<"savePassword" | "bumpEpoch", () => Promise<void>>>;
  advance(ms: number): void;
  now(): Date;
}

function harness(store: AuthStore, overrides: Partial<AuthDeclaration> = {}): Harness {
  let clock = Date.now();
  const directory = createMemoryAccounts();
  const delivery = createFakeDelivery();
  const hasher = createFakeHasher();
  const calls: Harness["calls"] = [];
  const errors: string[] = [];
  const after: Harness["after"] = {};
  const before: Harness["before"] = {};

  async function ahead(name: keyof Harness["before"]): Promise<void> {
    const hook = before[name];
    delete before[name];
    await hook?.();
  }

  async function step<T>(name: keyof Harness["after"], result: Promise<T>): Promise<T> {
    const value = await result;
    const hook = after[name];
    delete after[name];
    await hook?.();
    return value;
  }

  const watched = Object.fromEntries(
    METHODS.map((method) => [
      method,
      (...args: unknown[]) => {
        calls.push({ method, args });
        const result = (store[method] as (...input: unknown[]) => Promise<unknown>).apply(
          store,
          args,
        );
        return method === "insertSession" || method === "lockAccount"
          ? step(method, result)
          : result;
      },
    ]),
  ) as unknown as AuthStore;

  const auth = defineAuth({
    secret: "conformance-secret-conformance-secret",
    store: watched,
    accounts: {
      findByEmail: directory.accounts.findByEmail,
      findById: directory.accounts.findById,
      bumpEpoch: async (id) => {
        await ahead("bumpEpoch");
        await step("bumpEpoch", directory.accounts.bumpEpoch(id));
      },
    },
    methods: {
      code: true,
      password: {
        storage: {
          findByEmail: (email) => step("findPassword", directory.passwords.findByEmail(email)),
          save: async (accountId, hash) => {
            await ahead("savePassword");
            await directory.passwords.save(accountId, hash);
          },
        },
        hasher: {
          hash: (password) => step("hashPassword", hasher.hash(password)),
          verify: (password, hash) => step("verifyPassword", hasher.verify(password, hash)),
        },
      },
    },
    deliverCode: delivery.deliver,
    allowFakes: true,
    onError: (error) => errors.push(String((error as Error).message)),
    now: () => new Date(clock),
    ...overrides,
    // Most tests mail one address many times in a row: only the tests of the mail ceiling set a low one.
    limits: { codesPerHour: 30, ...overrides.limits },
  });

  return {
    auth,
    store,
    directory,
    delivery,
    hasher,
    calls,
    errors,
    after,
    before,
    advance: (ms) => {
      clock += ms;
    },
    now: () => new Date(clock),
  };
}

/** Asks for a code from one browser and reads what was delivered. */
async function askForCode(
  { auth, delivery }: Harness,
  email: string,
  from: {
    ip?: string;
    browserToken?: string | null;
    knownBrowser?: string;
    purpose?: "sign-in" | "password-reset";
  } = {},
) {
  const ip = from.ip ?? newIpv4();
  const input = {
    email,
    ip,
    browserToken: from.browserToken ?? null,
    knownBrowser: from.knownBrowser ?? null,
  };
  const { browserToken } =
    from.purpose === "password-reset"
      ? await auth.requestPasswordReset(input)
      : await auth.requestCode(input);
  await auth.settled();
  return { browserToken, ip, code: delivery.codeFor(email, from.purpose ?? "sign-in") };
}

/** An account that exists, and a session opened the real way. */
async function signIn(h: Harness, email = newEmail()): Promise<IssuedSession & { email: string }> {
  if (!(await h.directory.accounts.findByEmail(email))) h.directory.add(email);
  const asked = await askForCode(h, email);
  return { ...(await h.auth.verifyCode({ email, ...asked })), email };
}

async function addWithPassword(h: Harness, password = "a long first password") {
  const email = newEmail();
  const account = h.directory.add(email, { passwordHash: await h.hasher.hash(password) });
  return { email, password, account };
}

const wrongFor = (code: string): string => (code === "00000000" ? "11111111" : "00000000");

const refusal = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    const { code, message, field } = error as { code: string; message: string; field?: string };
    return { code, message, field };
  }
  throw new Error("conformance: expected a refusal, and the call succeeded");
};

const openQuota = (since: Date, overrides: Partial<AttemptQuota> = {}): AttemptQuota => ({
  repeatSince: since,
  since,
  maxPerEmailFromNetwork: 1_000,
  maxPerNetwork: 1_000,
  maxPerSite: 1_000,
  maxPerEmailForRepeats: 1_000,
  maxPerEmail: 1_000,
  ...overrides,
});

const attemptKeys = (overrides: Partial<AttemptKeys> = {}): AttemptKeys => ({
  action: "password",
  emailKey: newKey(),
  networkKey: newKey(),
  siteKey: newKey(),
  ...overrides,
});

function codeRecord(overrides: Partial<CodeRecord> = {}): CodeRecord {
  const createdAt = overrides.createdAt ?? new Date();
  return {
    id: randomUUID(),
    purpose: "sign-in",
    emailKey: newKey(),
    browserHash: newKey(),
    accountId: null,
    accountEpoch: null,
    codeHash: "00",
    attempts: 0,
    createdAt,
    expiresAt: new Date(createdAt.getTime() + 10 * MINUTE),
    usedAt: null,
    ...overrides,
  };
}

function sessionRecord(overrides: Partial<SessionRecord> = {}): SessionRecord {
  const createdAt = overrides.createdAt ?? new Date();
  return {
    id: randomUUID(),
    accountId: randomUUID(),
    tokenHash: newKey(),
    epoch: 0,
    createdAt,
    lastSeenAt: createdAt,
    expiresAt: new Date(createdAt.getTime() + DAY),
    absoluteExpiresAt: new Date(createdAt.getTime() + 2 * DAY),
    revokedAt: null,
    ...overrides,
  };
}

const count = (results: boolean[]): number => results.filter(Boolean).length;

export function runAuthConformance(name: string, setup: AuthConformanceSetup, skip = false): void {
  const suite = skip ? describe.skip : describe;
  suite(`auth conformance: ${name}`, () => {
    async function withStore(body: (store: AuthStore) => Promise<void>): Promise<void> {
      const { store, close } = await setup();
      try {
        await body(store);
      } finally {
        await close?.();
      }
    }
    const withAuth = (body: (h: Harness) => Promise<void>): Promise<void> =>
      withStore(async (store) => {
        const h = harness(store);
        await body(h);
        await h.auth.settled();
      });

    describe("store", () => {
      test("a quota admits exactly as many requests as it allows, even when they arrive together", () =>
        withStore(async (store) => {
          const at = new Date();
          const since = new Date(at.getTime() - 15 * MINUTE);
          const flood = async (keys: () => AttemptKeys, quota: Partial<AttemptQuota>) =>
            count(
              await Promise.all(
                Array.from({ length: 30 }, () =>
                  store.takeAttempt({ ...keys(), at }, openQuota(since, quota)),
                ),
              ),
            );
          const pair = attemptKeys();
          expect(await flood(() => pair, { maxPerEmailFromNetwork: 5 })).toBe(5);
          const { networkKey, siteKey } = attemptKeys();
          expect(
            await flood(() => attemptKeys({ networkKey, siteKey }), { maxPerNetwork: 7 }),
          ).toBe(7);
          const site = newKey();
          expect(await flood(() => attemptKeys({ siteKey: site }), { maxPerSite: 9 })).toBe(9);
          const emailKey = newKey();
          expect(await flood(() => attemptKeys({ emailKey }), { maxPerEmail: 11 })).toBe(11);
        }));

      test("past the repeats ceiling only a site that had not asked is served, and a refused request is not counted", () =>
        withStore(async (store) => {
          const at = new Date();
          const quota = openQuota(new Date(at.getTime() - MINUTE), {
            maxPerEmailForRepeats: 2,
            maxPerEmail: 4,
          });
          const emailKey = newKey();
          const mine = attemptKeys({ emailKey });
          const take = (keys: AttemptKeys) => store.takeAttempt({ ...keys, at }, quota);
          expect([await take(mine), await take(mine)]).toEqual([true, true]);
          expect(await take(mine)).toBe(false);
          // Another network of a site that already asked is a repeat too.
          expect(await take({ ...mine, networkKey: newKey() })).toBe(false);
          const newcomer = attemptKeys({ emailKey });
          expect(await take(newcomer)).toBe(true);
          expect(await take(newcomer)).toBe(false);
          // Three were accepted: the refused ones did not fill the absolute ceiling.
          expect(await take(attemptKeys({ emailKey }))).toBe(true);
          expect(await take(attemptKeys({ emailKey }))).toBe(false);
        }));

      test("requests older than the window stop counting, and forgetting clears one network or the whole address", () =>
        withStore(async (store) => {
          const start = Date.now();
          const emailKey = newKey();
          const one = attemptKeys({ emailKey });
          const two = attemptKeys({ emailKey });
          const take = (keys: AttemptKeys, minute: number) =>
            store.takeAttempt(
              { ...keys, at: new Date(start + minute * MINUTE) },
              openQuota(new Date(start + (minute - 15) * MINUTE), { maxPerEmailFromNetwork: 1 }),
            );
          expect([await take(one, 0), await take(two, 0)]).toEqual([true, true]);
          expect(await take(one, 14)).toBe(false);
          expect(await take(one, 16)).toBe(true);

          await store.forgetAttempts({ action: "password", emailKey, networkKey: one.networkKey });
          expect(await take(one, 17)).toBe(true);
          expect(await take(two, 10)).toBe(false);
          await store.forgetAttempts({ action: "password", emailKey });
          expect(await take(two, 10)).toBe(true);
        }));

      test("forgetting clears an address, never what its network or its site has asked for", () =>
        withStore(async (store) => {
          const keys = attemptKeys();
          const at = new Date();
          const since = new Date(at.getTime() - MINUTE);
          const take = (overrides: Partial<AttemptQuota>, emailKey = keys.emailKey) =>
            store.takeAttempt({ ...keys, emailKey, at }, openQuota(since, overrides));
          for (let request = 0; request < 3; request++) expect(await take({})).toBe(true);
          await store.forgetAttempts({ action: "password", emailKey: keys.emailKey });
          expect(await take({ maxPerEmail: 1 })).toBe(true);
          await store.forgetAttempts({
            action: "password",
            emailKey: keys.emailKey,
            networkKey: keys.networkKey,
          });
          expect(await take({ maxPerNetwork: 4 }, newKey())).toBe(false);
          expect(await take({ maxPerSite: 4 }, newKey())).toBe(false);
        }));

      test("an account keeps only its most recently used sessions, also when they are opened together", () =>
        withStore(async (store) => {
          const accountId = randomUUID();
          const start = Date.now();
          const open = (minute: number) =>
            sessionRecord({ accountId, createdAt: new Date(start + minute * MINUTE) });
          const [first, second, third] = [open(0), open(1), open(2)];
          for (const record of [first, second]) await store.insertSession(record, 2);
          // Used again, so the other one is now the least recently used.
          await store.touchSession(first.id, new Date(start + 90_000), first.expiresAt);
          await store.insertSession(third, 2);
          const isLive = async (record: SessionRecord) =>
            (await store.findSession(record.tokenHash))?.revokedAt === null;
          expect([await isLive(first), await isLive(second), await isLive(third)]).toEqual([
            true,
            false,
            true,
          ]);
          const many = Array.from({ length: 8 }, (_, index) => open(10 + index));
          await Promise.all(many.map((record) => store.insertSession(record, 3)));
          const live = await Promise.all([first, third, ...many].map(isLive));
          expect(count(live)).toBe(3);
        }));

      test("a code takes at most N tries even when they arrive together, and an expired or used one takes none", () =>
        withStore(async (store) => {
          const record = codeRecord();
          await store.replaceCode(record);
          const now = record.createdAt;
          const tries = await Promise.all(
            Array.from({ length: 12 }, () => store.registerCodeAttempt(record.id, 5, now)),
          );
          // Each counted try learns its own number: only one of them can be the first.
          expect(tries.filter((number) => number !== null).sort()).toEqual([1, 2, 3, 4, 5]);

          const expired = codeRecord();
          await store.replaceCode(expired);
          expect(await store.registerCodeAttempt(expired.id, 5, expired.expiresAt)).toBeNull();
          expect(await store.findLiveCode(expired, expired.expiresAt)).toBeNull();

          const used = codeRecord();
          await store.replaceCode(used);
          await store.consumeCode(used.id, now);
          expect(await store.registerCodeAttempt(used.id, 5, used.createdAt)).toBeNull();
        }));

      test("a code is consumed exactly once, even when two requests redeem it together", () =>
        withStore(async (store) => {
          const record = codeRecord();
          await store.replaceCode(record);
          const results = await Promise.all(
            Array.from({ length: 8 }, () => store.consumeCode(record.id, record.createdAt)),
          );
          expect(count(results)).toBe(1);
        }));

      test("a new code retires only the earlier one of the same purpose, address and browser, even written together", () =>
        withStore(async (store) => {
          const emailKey = newKey();
          const browserHash = newKey();
          const mine = codeRecord({ emailKey, browserHash });
          const reset = codeRecord({ emailKey, browserHash, purpose: "password-reset" });
          const other = codeRecord({ emailKey });
          for (const record of [mine, reset, other]) await store.replaceCode(record);
          const live = async (record: CodeRecord) =>
            (await store.findLiveCode(record, record.createdAt))?.id ?? null;
          expect([await live(mine), await live(reset), await live(other)]).toEqual([
            mine.id,
            reset.id,
            other.id,
          ]);
          const together = Array.from({ length: 6 }, (_, index) =>
            codeRecord({ emailKey, browserHash, createdAt: new Date(Date.now() + index) }),
          );
          await Promise.all(together.map((record) => store.replaceCode(record)));
          const newest = await live(mine);
          await store.consumeCode(newest as string, new Date());
          // Exactly one of them was left live, so spending it leaves none.
          expect(await live(mine)).toBeNull();
          expect([await live(reset), await live(other)]).toEqual([reset.id, other.id]);
        }));

      test("sessions are found by token hash; revoking one or all of an account ends them and leaves other accounts alone", () =>
        withStore(async (store) => {
          const accountId = randomUUID();
          const one = sessionRecord({ accountId });
          const two = sessionRecord({ accountId });
          const stranger = sessionRecord();
          for (const record of [one, two, stranger]) await store.insertSession(record, 100);
          expect(await store.findSession(one.tokenHash)).toEqual(one);
          expect(await store.findSession(newKey())).toBeNull();

          const later = new Date(one.createdAt.getTime() + MINUTE);
          await store.touchSession(one.id, later, two.absoluteExpiresAt);
          expect((await store.findSession(one.tokenHash))?.expiresAt).toEqual(
            two.absoluteExpiresAt,
          );

          await store.revokeSession(one.id, later);
          await store.touchSession(one.id, new Date(later.getTime() + MINUTE), later);
          expect((await store.findSession(one.tokenHash))?.revokedAt).toEqual(later);
          expect((await store.findSession(one.tokenHash))?.lastSeenAt).toEqual(later);

          expect(await store.revokeSessions(accountId, later)).toBe(1);
          expect((await store.findSession(two.tokenHash))?.revokedAt).toEqual(later);
          expect((await store.findSession(stranger.tokenHash))?.revokedAt).toBeNull();
        }));

      test("writes that meet on the same rows finish without an error, and ended sessions stay ended", () =>
        withStore(async (store) => {
          const accountId = randomUUID();
          const records = Array.from({ length: 8 }, () => sessionRecord({ accountId }));
          for (const record of records) await store.insertSession(record, 100);
          const keys = attemptKeys();
          const at = new Date();
          for (let request = 0; request < 20; request++)
            await store.takeAttempt({ ...keys, at }, openQuota(new Date(at.getTime() - MINUTE)));
          const later = new Date(at.getTime() + DAY);
          const touchAll = () => records.map((record) => store.touchSession(record.id, at, later));
          await Promise.all([
            ...touchAll(),
            store.revokeSessions(accountId, at),
            ...records.map((record) => store.revokeSession(record.id, at)),
            ...touchAll(),
            ...Array.from({ length: 4 }, () => store.forgetAttempts(keys)),
          ]);
          for (const record of records)
            expect((await store.findSession(record.tokenHash))?.revokedAt).not.toBeNull();
        }));

      test("an account lease has one holder at a time, is released only by it and ends on its own", () =>
        withStore(async (store) => {
          const accountId = randomUUID();
          const at = new Date();
          const until = new Date(at.getTime() + MINUTE);
          const take = (holder: string, now = at) =>
            store.lockAccount({ accountId, holder, now, until });
          const holders = Array.from({ length: 10 }, () => randomUUID());
          const taken = await Promise.all(holders.map((holder) => take(holder)));
          expect(count(taken)).toBe(1);
          const winner = holders[taken.indexOf(true)] as string;
          await store.unlockAccount(accountId, "somebody-else");
          expect(await take("second")).toBe(false);
          await store.unlockAccount(accountId, winner);
          expect(await take("second")).toBe(true);
          expect(await take("third", until)).toBe(true);
        }));

      test("voiding an account's codes leaves them unspendable and those of others alone", () =>
        withStore(async (store) => {
          const accountId = randomUUID();
          const [mine, theirs] = [
            codeRecord({ accountId }),
            codeRecord({ accountId: randomUUID() }),
          ];
          for (const record of [mine, theirs]) await store.replaceCode(record);
          await store.voidCodes(accountId, new Date());
          expect(await store.consumeCode(mine.id, new Date())).toBe(false);
          expect(await store.consumeCode(theirs.id, new Date())).toBe(true);
        }));

      test("purging removes what is dead and keeps what is alive", () =>
        withStore(async (store) => {
          const now = Date.now();
          const before = { dead: new Date(now - DAY), attempts: new Date(now - 15 * MINUTE) };
          const old = new Date(now - 3 * DAY);
          const deadCode = codeRecord({ createdAt: old });
          const liveCode = codeRecord();
          const deadSession = sessionRecord({ createdAt: old });
          const liveSession = sessionRecord();
          await store.replaceCode(deadCode);
          await store.replaceCode(liveCode);
          await store.insertSession(deadSession, 100);
          await store.insertSession(liveSession, 100);
          const keys = attemptKeys();
          const quota = openQuota(before.attempts, { maxPerEmailFromNetwork: 1 });
          await store.takeAttempt({ ...keys, at: new Date(now) }, quota);

          await store.purge(before);

          expect(await store.findSession(deadSession.tokenHash)).toBeNull();
          expect(await store.findSession(liveSession.tokenHash)).not.toBeNull();
          expect(await store.findLiveCode(deadCode, old)).toBeNull();
          expect(await store.findLiveCode(liveCode, liveCode.createdAt)).not.toBeNull();
          expect(await store.takeAttempt({ ...keys, at: new Date(now) }, quota)).toBe(false);
        }));
    });

    describe("codes", () => {
      test("codes, tokens, addresses and networks reach the store only as hashes", () =>
        withAuth(async (h) => {
          const email = newEmail();
          h.directory.add(email);
          const ip = newIpv4();
          const asked = await askForCode(h, email, { ip });
          const session = await h.auth.verifyCode({ email, ...asked });
          await h.auth.authenticate(session.token);
          const stored = JSON.stringify(h.calls);
          for (const secret of [email, ip, asked.code, asked.browserToken, session.token])
            expect(stored).not.toContain(secret);
          // Not the unkeyed hash either: a copy of the database must not allow trying every code.
          const record = h.calls.find((call) => call.method === "replaceCode")
            ?.args[0] as CodeRecord;
          for (const guess of [asked.code, `${record.id}:${asked.code}`])
            expect(stored).not.toContain(createHash("sha256").update(guess).digest("hex"));
        }));

      test("asking for a code is the same work and the same answer with or without an account", () =>
        withAuth(async (h) => {
          const known = newEmail();
          const disabled = newEmail();
          h.directory.add(known);
          h.directory.add(disabled, { active: false });
          const ask = async (email: string) => {
            h.calls.length = 0;
            const answer = await h.auth.requestCode({ email, ip: newIpv4(), browserToken: null });
            await h.auth.settled();
            return {
              answer,
              work: h.calls.map((call) => call.method).filter((m) => m !== "purge"),
            };
          };
          const first = await ask(known);
          for (const email of [newEmail(), disabled]) {
            const other = await ask(email);
            expect(other.work).toEqual(first.work);
            expect(other.answer.expiresInMs).toBe(first.answer.expiresInMs);
            expect(other.answer.browserToken).toHaveLength(first.answer.browserToken.length);
          }
          expect(h.delivery.sent.map((sent) => sent.email)).toEqual([known]);
        }));

      /** An application whose directory, like many databases, matches an address whatever its accents. */
      function accentBlindHarness(store: AuthStore) {
        const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "");
        const directory = createMemoryAccounts();
        const h = harness(store, {
          accounts: {
            ...directory.accounts,
            findByEmail: (email) => directory.accounts.findByEmail(fold(email)),
          },
          methods: {
            code: true,
            password: {
              storage: {
                ...directory.passwords,
                findByEmail: (email) => directory.passwords.findByEmail(fold(email)),
              },
              hasher: createFakeHasher(),
            },
          },
        });
        return { ...h, directory };
      }

      // A variant would get limits of its own, and a code for it would go to whoever holds that other address.
      test("a spelling the directory folds into an account's address is no account", () =>
        withStore(async (store) => {
          const h = accentBlindHarness(store);
          const email = newEmail();
          const password = "a long first password";
          h.directory.add(email, { passwordHash: await createFakeHasher().hash(password) });
          const variant = email.replace("a", "\u00e1");
          for (const send of [h.auth.requestCode, h.auth.requestPasswordReset])
            await send({ email: variant, ip: newIpv4(), browserToken: null });
          await h.auth.settled();
          expect(h.delivery.sent).toEqual([]);
          const enter = h.auth.signInWithPassword({ email: variant, password, ip: newIpv4() });
          expect((await refusal(enter)).code).toBe("invalid_credentials");
          await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
        }));

      test("an address is the same whatever its case or the way its accents were typed", () =>
        withStore(async (store) => {
          const directory = createMemoryAccounts();
          const stored = `Caf\u00c9-${randomUUID().slice(0, 8)}@Example.test`;
          const account = directory.add(stored);
          // Kept as the application wrote it, and found whatever the case.
          directory.update(account.id, { email: stored });
          const h = harness(store, {
            accounts: {
              ...directory.accounts,
              findByEmail: async (email) =>
                email === stored.toLowerCase() ? directory.accounts.findById(account.id) : null,
            },
          });
          const typed = stored.normalize("NFD").toUpperCase();
          const asked = await askForCode(h, stored.toLowerCase());
          const { knownBrowser } = await h.auth.verifyCode({ email: typed, ...asked });
          // The proof is for the address in its one form, however the directory wrote it.
          for (let time = 0; time < 120; time++)
            await h.auth
              .requestCode({ email: typed, ip: newIpv4(), browserToken: null })
              .catch(() => {});
          await h.auth.requestCode({
            email: typed,
            ip: newIpv4(),
            browserToken: null,
            knownBrowser: knownBrowser.token,
          });
        }));

      test("every refused code reads the same for an address with an account and one without", () =>
        withAuth(async (h) => {
          const known = newEmail();
          const unknown = newEmail();
          h.directory.add(known);
          const mine = await askForCode(h, known);
          const theirs = await h.auth.requestCode({
            email: unknown,
            ip: newIpv4(),
            browserToken: null,
          });
          for (let attempt = 0; attempt < 7; attempt++) {
            const asKnown = await refusal(
              h.auth.verifyCode({
                email: known,
                code: wrongFor(mine.code),
                browserToken: mine.browserToken,
                ip: newIpv4(),
              }),
            );
            const asUnknown = await refusal(
              h.auth.verifyCode({
                email: unknown,
                code: wrongFor(mine.code),
                browserToken: theirs.browserToken,
                ip: newIpv4(),
              }),
            );
            expect(asUnknown).toEqual(asKnown);
            expect(asKnown.code).toBe("invalid_code");
          }
        }));

      // A code already in a mailbox must not outlive taking the account back.
      test("a code asked before the password was reset or every session was ended opens nothing", () =>
        withAuth(async (h) => {
          const { email, password, account } = await addWithPassword(h);
          const takeBack = [
            () => h.auth.endAllSessions(account.id),
            async () => {
              const reset = await askForCode(h, email, { purpose: "password-reset" });
              await h.auth.resetPassword({ email, ...reset, newPassword: `${password} again` });
            },
          ];
          for (const act of takeBack) {
            const signInCode = await askForCode(h, email);
            const resetCode = await askForCode(h, email, { purpose: "password-reset" });
            // The reset below asks for a code of its own, from another browser.
            await act();
            const enter = h.auth.verifyCode({ email, ...signInCode });
            expect((await refusal(enter)).code).toBe("invalid_code");
            const newPassword = "the password of whoever held the code";
            const change = h.auth.resetPassword({ email, ...resetCode, newPassword });
            expect((await refusal(change)).code).toBe("invalid_code");
          }
          await h.auth.verifyCode({ email, ...(await askForCode(h, email)) });
        }));

      test("a code works once and is dead after it expires, even with the right digits", () =>
        withAuth(async (h) => {
          const email = newEmail();
          h.directory.add(email);
          const asked = await askForCode(h, email);
          await h.auth.verifyCode({ email, ...asked });
          expect((await refusal(h.auth.verifyCode({ email, ...asked }))).code).toBe("invalid_code");

          const late = await askForCode(h, email);
          h.advance(10 * MINUTE);
          expect((await refusal(h.auth.verifyCode({ email, ...late }))).code).toBe("invalid_code");
        }));

      test("after the allowed wrong tries the code is dead, even for the right digits, also when they arrive together", () =>
        withAuth(async (h) => {
          const email = newEmail();
          h.directory.add(email);
          const asked = await askForCode(h, email);
          const wrong = {
            email,
            code: wrongFor(asked.code),
            browserToken: asked.browserToken,
            ip: newIpv4(),
          };
          const results = await Promise.allSettled(
            Array.from({ length: 5 }, () => h.auth.verifyCode(wrong)),
          );
          expect(results.every((result) => result.status === "rejected")).toBe(true);
          expect((await refusal(h.auth.verifyCode({ email, ...asked }))).code).toBe("invalid_code");
        }));

      test("redeeming the right code several times at once opens one session", () =>
        withAuth(async (h) => {
          const email = newEmail();
          h.directory.add(email);
          const asked = await askForCode(h, email);
          const results = await Promise.allSettled(
            Array.from({ length: 4 }, () => h.auth.verifyCode({ email, ...asked })),
          );
          expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        }));

      test("a code is redeemed only by the browser that asked, and other browsers cost it no tries", () =>
        withAuth(async (h) => {
          const email = newEmail();
          h.directory.add(email);
          const mine = await askForCode(h, email);
          const theirs = await h.auth.requestCode({ email, ip: newIpv4(), browserToken: null });
          for (let attempt = 0; attempt < 6; attempt++)
            for (const browserToken of [theirs.browserToken, null])
              expect(
                (
                  await refusal(
                    h.auth.verifyCode({ email, code: mine.code, browserToken, ip: newIpv4() }),
                  )
                ).code,
              ).toBe("invalid_code");
          await h.auth.verifyCode({ email, ...mine });
        }));

      test("another sender cannot retire a person's code, and a browser token that is not ours is replaced", () =>
        withAuth(async (h) => {
          const email = newEmail();
          h.directory.add(email);
          const mine = await askForCode(h, email);
          const other = await h.auth.requestCode({ email, ip: newIpv4(), browserToken: "short" });
          expect(other.browserToken).not.toBe("short");
          await h.auth.verifyCode({ email, ...mine });
        }));

      test("a sign-in code never resets a password, and a reset code never signs in", () =>
        withAuth(async (h) => {
          const { email } = await addWithPassword(h);
          const signInCode = await askForCode(h, email);
          const resetCode = await askForCode(h, email, {
            purpose: "password-reset",
            browserToken: signInCode.browserToken,
          });
          const newPassword = "another long password";
          expect(
            (await refusal(h.auth.resetPassword({ email, ...signInCode, newPassword }))).code,
          ).toBe("invalid_code");
          if (resetCode.code !== signInCode.code)
            expect((await refusal(h.auth.verifyCode({ email, ...resetCode }))).code).toBe(
              "invalid_code",
            );
          await h.auth.verifyCode({ email, ...signInCode });
          await h.auth.resetPassword({ email, ...resetCode, newPassword });
        }));

      test("a code opens nothing once the account is inactive or the address is no longer its own", () =>
        withAuth(async (h) => {
          for (const change of [{ active: false }, { email: newEmail() }]) {
            const email = newEmail();
            const account = h.directory.add(email);
            const asked = await askForCode(h, email);
            h.directory.update(account.id, change);
            expect((await refusal(h.auth.verifyCode({ email, ...asked }))).code).toBe(
              "invalid_code",
            );
          }
        }));

      // Otherwise the time the answer takes would tell an address with an account from one without.
      test("the answer does not wait for the delivery", () =>
        withStore(async (store) => {
          let release = (): void => {};
          const h = harness(store, {
            deliverCode: () => new Promise<void>((resolve) => (release = resolve)),
          });
          const email = newEmail();
          h.directory.add(email);
          const answered = await Promise.race([
            h.auth.requestCode({ email, ip: newIpv4(), browserToken: null }).then(() => true),
            Bun.sleep(2_000).then(() => false),
          ]);
          expect(answered).toBe(true);
          await Bun.sleep(5);
          release();
          await h.auth.settled();
        }));

      test("a failed delivery is reported without the address or the code, and the answer is unaffected", () =>
        withStore(async (store) => {
          let delivered = "";
          const h = harness(store, {
            deliverCode: async (delivery) => {
              delivered = delivery.code;
              throw new Error(`no mailbox for ${delivery.email} (${delivery.code})`);
            },
          });
          const email = newEmail();
          h.directory.add(email);
          await h.auth.requestCode({ email, ip: newIpv4(), browserToken: null });
          await h.auth.settled();
          expect(h.errors).toHaveLength(1);
          expect(h.errors[0]).not.toContain(email);
          expect(h.errors[0]).not.toContain(delivered);
        }));
    });

    describe("limits", () => {
      test("code requests are limited per address and network, the same with or without an account, and the window passes", () =>
        withAuth(async (h) => {
          const known = newEmail();
          h.directory.add(known);
          for (const email of [known, newEmail()]) {
            const ip = newIpv4();
            const ask = () => h.auth.requestCode({ email, ip, browserToken: null });
            for (let request = 0; request < 5; request++) await ask();
            await expect(ask()).rejects.toMatchObject({
              code: "rate_limited",
              retryAfterSeconds: 900,
            });
            h.advance(16 * MINUTE);
            await ask();
          }
        }));

      test("a stranger cannot lock the owner out, not even with every network of an IPv6 allocation", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { codesPerHour: 5 } });
          const email = newEmail();
          h.directory.add(email);
          const site = newSite();
          let accepted = 0;
          // Sixty /64 networks of one /48, more than the ceiling of the address, five requests each.
          for (let block = 0; block < 60; block++)
            for (let request = 0; request < 5; request++)
              await h.auth
                .requestCode({
                  email,
                  ip: `${site}:${block.toString(16)}::1`,
                  browserToken: null,
                })
                .then(
                  () => accepted++,
                  () => {},
                );
          // The hourly ceiling on mail: two thirds for a site that keeps asking, the rest for others.
          expect(accepted).toBe(4);
          const mine = await askForCode(h, email);
          await h.auth.verifyCode({ email, ...mine });
        }));

      test("strangers spread over many networks cannot crowd out a browser that signed in before", () =>
        withStore(async (store) => {
          const small = { maxPerEmailFromNetwork: 2, maxPerEmailForRepeats: 3, maxPerEmail: 6 };
          const h = harness(store, { limits: { codeRequests: small, passwordAttempts: small } });
          const { email, password } = await addWithPassword(h);
          const enter = (given: string, knownBrowser?: string) =>
            h.auth.signInWithPassword({
              email,
              password: given,
              ip: newIpv4(),
              knownBrowser: knownBrowser ?? null,
            });
          const crowd = async () => {
            for (let sender = 0; sender < 8; sender++) {
              await askForCode(h, email).catch(() => {});
              await enter("a wrong password").catch(() => {});
            }
          };
          const first = await enter(password);
          const proof = first.knownBrowser.token;
          await crowd();

          expect((await refusal(askForCode(h, email))).code).toBe("rate_limited");
          expect((await refusal(enter(password))).code).toBe("rate_limited");

          await h.auth.verifyCode({
            email,
            ...(await askForCode(h, email, { knownBrowser: proof })),
          });
          await askForCode(h, email, { knownBrowser: proof, purpose: "password-reset" });
          await enter(password, proof);
          // A signed-in person changing the password is not crowded out either.
          await h.auth.setPassword({
            sessionToken: first.token,
            currentPassword: password,
            newPassword: "a long second password",
            ip: newIpv4(),
          });
        }));

      test("the proof of a known browser holds for one address, for a while, and under a ceiling of its own", () =>
        withStore(async (store) => {
          const small = { maxPerEmailFromNetwork: 2, maxPerEmailForRepeats: 3, maxPerEmail: 6 };
          const h = harness(store, { limits: { codeRequests: small } });
          const victim = await signIn(h);
          const other = await signIn(h);
          const ask = (knownBrowser: string) => askForCode(h, victim.email, { knownBrowser });
          const crowd = async () => {
            for (let sender = 0; sender < 8; sender++)
              await askForCode(h, victim.email).catch(() => {});
          };
          await crowd();

          const [expiry = "", mac = ""] = victim.knownBrowser.token.split(".");
          for (const useless of [other.knownBrowser.token, `${Number(expiry) + 1}.${mac}`, "1.00"])
            expect((await refusal(ask(useless))).code).toBe("rate_limited");

          let served = 0;
          for (let request = 0; request < 20; request++)
            await ask(victim.knownBrowser.token).then(
              () => served++,
              () => {},
            );
          expect(served).toBeGreaterThan(0);
          expect(served).toBeLessThanOrEqual(small.maxPerEmail);

          h.advance(181 * DAY);
          await crowd();
          expect((await refusal(ask(victim.knownBrowser.token))).code).toBe("rate_limited");
        }));

      test("the addresses of one IPv6 /64 are one network", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { codeRequests: { maxPerNetwork: 2 } } });
          const site = newSite();
          const ask = (ip: string) =>
            h.auth.requestCode({ email: newEmail(), ip, browserToken: null });
          await ask(`${site}:1::1`);
          await ask(`${site}:0001:ffff:ffff:ffff:ffff`);
          await expect(ask(`${site}:1:abcd::9`)).rejects.toMatchObject({ code: "rate_limited" });
          await ask(`${site}:2::1`);
        }));

      // Forgetting on success must not hand one network an unlimited number of hash computations.
      test("successful sign-ins still count against their network", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { passwordAttempts: { maxPerNetwork: 4 } } });
          const { email, password } = await addWithPassword(h);
          const ip = newIpv4();
          const enter = () => h.auth.signInWithPassword({ email, password, ip });
          for (let time = 0; time < 4; time++) await enter();
          expect((await refusal(enter())).code).toBe("rate_limited");
        }));

      test("hashing is capped, and whoever does not fit is refused after a bounded wait", () =>
        withStore(async (store) => {
          let running = 0;
          let most = 0;
          const release: (() => void)[] = [];
          let held = false;
          const fake = createFakeHasher();
          const h = harness(store, {
            methods: {
              password: {
                storage: createMemoryAccounts().passwords,
                hashing: { concurrency: 2, maxWaiting: 3, maxWaitMs: 1_000 },
                hasher: {
                  hash: (password) => fake.hash(password),
                  verify: async (password, hash) => {
                    most = Math.max(most, ++running);
                    if (held) await new Promise<void>((resolve) => release.push(resolve));
                    running -= 1;
                    return fake.verify(password, hash);
                  },
                },
              },
            },
          });
          held = true;
          const outcomes: string[] = [];
          const tries = Array.from({ length: 8 }, () =>
            h.auth
              .signInWithPassword({ email: newEmail(), password: "whatever long", ip: newIpv4() })
              .catch((error: { code: string }) => outcomes.push(error.code)),
          );
          const refused = async (howMany: number) => {
            for (let time = 0; time < 300 && outcomes.length < howMany; time++) await Bun.sleep(10);
            await Bun.sleep(50);
            return outcomes;
          };
          // Two run and three wait: the other three are turned away at once.
          expect(await refused(3)).toEqual(Array(3).fill("rate_limited"));
          // The two running ones are never released meanwhile: the waiting ones give up on their own.
          expect(await refused(6)).toEqual(Array(6).fill("rate_limited"));
          expect(most).toBe(2);
          held = false;
          for (const done of release) done();
          await Promise.all(tries);
          expect(outcomes.slice(6)).toEqual(["invalid_credentials", "invalid_credentials"]);
        }));

      // A cap on hashing must not let a flood from strangers keep the owner of an account out.
      /** One wrong guess from a new network, at a code this browser asked for. */
      async function wrongGuess(
        h: Harness,
        email: string,
        asked: { browserToken: string; code: string },
        from: { ip?: string; purpose?: "sign-in" | "password-reset" } = {},
      ) {
        const input = {
          email,
          browserToken: asked.browserToken,
          code: wrongFor(asked.code),
          ip: from.ip ?? newIpv4(),
        };
        const attempt =
          from.purpose === "password-reset"
            ? h.auth.resetPassword({ ...input, newPassword: "a long guessed password" })
            : h.auth.verifyCode(input);
        return (await refusal(attempt)).code;
      }

      // Without a budget over time, each new code would give a stranger a new set of tries.
      /** Spends the guess budget as a stranger would: new codes, three wrong tries at each, the first of them free. */
      async function spendCodeBudget(h: Harness, email: string, codes = 3) {
        for (let round = 0; round < codes; round++) {
          const asked = await askForCode(h, email);
          for (let time = 0; time < 3; time++) await wrongGuess(h, email, asked);
        }
      }

      // Without a budget over time, each new code would give a stranger a new set of tries.
      test("tries after a code's first share one budget across codes, purposes and networks", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { failedGuesses: { codes: 6 } } });
          const { email } = await addWithPassword(h);
          const unknown = newEmail();
          for (const address of [email, unknown]) {
            for (const purpose of ["sign-in", "password-reset", "sign-in"] as const) {
              const asked =
                address === unknown
                  ? { code: "00000000", ...(await requestUnknown(h, address, purpose)) }
                  : await askForCode(h, address, { purpose });
              for (let time = 0; time < 3; time++) {
                expect(await wrongGuess(h, address, asked, { purpose })).toBe("invalid_code");
                // Long enough for the purge to run between guesses: it must keep what the budget still counts.
                h.advance(MINUTE);
              }
              h.advance(30 * MINUTE);
            }
            const next =
              address === unknown
                ? { code: "00000000", ...(await requestUnknown(h, address, "sign-in")) }
                : await askForCode(h, address);
            expect(await wrongGuess(h, address, next)).toBe("invalid_code");
            // The budget is gone: a second try is no longer compared, so even the right code is refused.
            const input = { email: address, ...next, ip: newIpv4() };
            expect((await refusal(h.auth.verifyCode(input))).code).toBe("invalid_code");
          }
          h.advance(25 * 60 * MINUTE);
          const later = await askForCode(h, email);
          await wrongGuess(h, email, later);
          await h.auth.verifyCode({ email, ...later });
        }));

      async function requestUnknown(
        h: Harness,
        email: string,
        purpose: "sign-in" | "password-reset",
      ) {
        const input = { email, ip: newIpv4(), browserToken: null };
        const { browserToken } =
          purpose === "sign-in"
            ? await h.auth.requestCode(input)
            : await h.auth.requestPasswordReset(input);
        return { browserToken };
      }

      // Knowing an address must not be enough to keep its owner out.
      test("with the guess budget spent by strangers, a code just mailed still signs a new browser in or resets", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { failedGuesses: { codes: 6, passwords: 6 } } });
          const { email } = await addWithPassword(h);
          await spendCodeBudget(h, email);
          for (let time = 0; time < 6; time++)
            await refusal(
              h.auth.signInWithPassword({ email, password: "a wrong password", ip: newIpv4() }),
            );
          await h.auth.verifyCode({ email, ...(await askForCode(h, email)) });
          const reset = await askForCode(h, email, { purpose: "password-reset" });
          await h.auth.resetPassword({ email, ...reset, newPassword: "another long password" });
        }));

      test("a browser that signed in before may mistype a code after strangers spent the budget", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { failedGuesses: { codes: 6 } } });
          const first = await signIn(h);
          const { email } = first;
          await spendCodeBudget(h, email);
          const fresh = await askForCode(h, email);
          await wrongGuess(h, email, fresh);
          expect((await refusal(h.auth.verifyCode({ email, ...fresh }))).code).toBe("invalid_code");
          const knownBrowser = first.knownBrowser.token;
          const own = await askForCode(h, email, { knownBrowser });
          await refusal(
            h.auth.verifyCode({ email, ...own, code: wrongFor(own.code), knownBrowser }),
          );
          await h.auth.verifyCode({ email, ...own, knownBrowser });
        }));

      // Fifteen-minute windows alone would let strangers mail one inbox thousands of times a day.
      test("code mail to one address has a ceiling over an hour, so a burst passes within it", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { codesPerHour: 6 } });
          const first = await signIn(h);
          const { email } = first;
          const ask = async (knownBrowser: string | null = null) => {
            await h.auth.requestCode({ email, ip: newIpv4(), browserToken: null, knownBrowser });
            // The purge runs behind the answer: let it, as it would between two real requests.
            await h.auth.settled();
          };
          for (let time = 0; time < 5; time++) {
            await ask();
            h.advance(MINUTE);
          }
          h.advance(20 * MINUTE);
          expect((await refusal(ask())).code).toBe("rate_limited");
          await ask(first.knownBrowser.token);
          h.advance(61 * MINUTE);
          await ask();
        }));

      // Counted by the hour alone, two places asking without pause would be new again every hour.
      test("a site that asked that day keeps only its share of the mail, hour after hour", () =>
        withStore(async (store) => {
          const h = harness(store, {
            limits: { codesPerHour: 5, failedGuesses: { windowMs: 60 * MINUTE } },
          });
          const email = newEmail();
          h.directory.add(email);
          const strangers = [newIpv4(), newIpv4()];
          const flood = async () => {
            for (const ip of strangers)
              for (let time = 0; time < 5; time++) {
                await h.auth.requestCode({ email, ip, browserToken: null }).catch(() => {});
                await h.auth.settled();
              }
          };
          await flood();
          expect((await refusal(askForCode(h, email))).code).toBe("rate_limited");
          for (let hour = 0; hour < 3; hour++) {
            h.advance(61 * MINUTE);
            await flood();
            await askForCode(h, email);
          }
        }));

      test("a share of the hourly mail per network leaves a person who asked room to ask again", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { codesPerHour: 9, codesPerHourPerNetwork: 3 } });
          const email = newEmail();
          h.directory.add(email);
          const person = newIpv4();
          const other = newIpv4();
          const mine = await askForCode(h, email, { ip: person });
          let accepted = 0;
          for (let time = 0; time < 9; time++) {
            const asked = h.auth.requestCode({ email, ip: other, browserToken: null });
            await asked.then(
              () => accepted++,
              () => {},
            );
          }
          expect(accepted).toBe(3);
          await askForCode(h, email, { ip: person, browserToken: mine.browserToken });
        }));

      test("a guess budget longer than a day is kept that long", () =>
        withStore(async (store) => {
          const h = harness(store, {
            limits: { failedGuesses: { codes: 3, windowMs: 48 * 60 * MINUTE } },
          });
          const email = newEmail();
          h.directory.add(email);
          for (let round = 0; round < 3; round++) {
            const asked = await askForCode(h, email);
            await wrongGuess(h, email, asked);
            await wrongGuess(h, email, asked);
          }
          h.advance(30 * 60 * MINUTE);
          const asked = await askForCode(h, email);
          await h.auth.settled();
          await wrongGuess(h, email, asked);
          expect((await refusal(h.auth.verifyCode({ email, ...asked }))).code).toBe("invalid_code");
        }));

      test("an operator can clear what strangers asked and guessed against one address", () =>
        withStore(async (store) => {
          const h = harness(store, {
            limits: { codesPerHour: 3, failedGuesses: { passwords: 3 } },
          });
          const { email, password } = await addWithPassword(h);
          const enter = (given: string) =>
            h.auth.signInWithPassword({ email, password: given, ip: newIpv4() });
          for (let time = 0; time < 3; time++) {
            await askForCode(h, email);
            await refusal(enter("a wrong password"));
          }
          expect((await refusal(askForCode(h, email))).code).toBe("rate_limited");
          expect((await refusal(enter(password))).code).toBe("rate_limited");
          await h.auth.forgetLimits(email.toUpperCase());
          await askForCode(h, email);
          await enter(password);
        }));

      test("one network cannot spend an address's guess budget, and right codes spend none of it", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { failedGuesses: { codes: 6 } } });
          const email = newEmail();
          h.directory.add(email);
          for (let time = 0; time < 8; time++) {
            const asked = await askForCode(h, email);
            await wrongGuess(h, email, asked);
            await h.auth.verifyCode({ email, ...asked });
            h.advance(20 * MINUTE);
          }
          const ip = newIpv4();
          const asked = await askForCode(h, email);
          const outcomes: string[] = [];
          for (let time = 0; time < 3; time++)
            outcomes.push(await wrongGuess(h, email, asked, { ip }));
          expect(outcomes).toEqual(["invalid_code", "invalid_code", "invalid_code"]);
          // This network's third is used up: from it, not even the right code is compared any more.
          expect((await refusal(h.auth.verifyCode({ email, ...asked, ip }))).code).toBe(
            "invalid_code",
          );
          await signIn(h, email);
        }));

      test("wrong passwords have a budget over a day, which a reset by code opens again", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { failedGuesses: { passwords: 6 } } });
          const { email, password } = await addWithPassword(h);
          const enter = (given: string) =>
            h.auth.signInWithPassword({ email, password: given, ip: newIpv4() });
          for (let time = 0; time < 6; time++) {
            expect((await refusal(enter("a wrong password"))).code).toBe("invalid_credentials");
            h.advance(20 * MINUTE);
          }
          expect((await refusal(enter(password))).code).toBe("rate_limited");
          const reset = await askForCode(h, email, { purpose: "password-reset" });
          await h.auth.resetPassword({ email, ...reset, newPassword: "another long password" });
          await enter("another long password");
        }));

      test("a browser that signed in before goes ahead of a full hashing queue", () =>
        withStore(async (store) => {
          const fake = createFakeHasher();
          const directory = createMemoryAccounts();
          const served: string[] = [];
          const release: (() => void)[] = [];
          let held = false;
          const h = harness(store, {
            methods: {
              password: {
                storage: directory.passwords,
                hashing: { concurrency: 1, maxWaiting: 2, maxWaitMs: 2_000 },
                hasher: {
                  hash: (password) => fake.hash(password),
                  verify: async (password, hash) => {
                    served.push(password);
                    if (held) await new Promise<void>((resolve) => release.push(resolve));
                    return fake.verify(password, hash);
                  },
                },
              },
            },
            accounts: directory.accounts,
          });
          const email = newEmail();
          const password = "a long first password";
          directory.add(email, { passwordHash: await fake.hash(password) });
          const own = await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
          served.length = 0;
          held = true;
          const stranger = () =>
            h.auth
              .signInWithPassword({ email: newEmail(), password: "a stranger", ip: newIpv4() })
              .catch((error: { code: string }) => error.code);
          const strangers = [stranger(), stranger(), stranger()];
          await Bun.sleep(30);
          expect(await stranger()).toBe("rate_limited");
          const owner = h.auth.signInWithPassword({
            email,
            password,
            ip: newIpv4(),
            knownBrowser: own.knownBrowser.token,
          });
          await Bun.sleep(30);
          held = false;
          for (const done of release) done();
          await owner;
          await Promise.all(strangers);
          expect(served.indexOf(password)).toBe(1);
        }));

      // A burst from a few allocations must not take every waiting place, nor charge anyone for being turned away.
      test("one site takes only a few places of the hashing queue, and a refusal there costs no guess", () =>
        withStore(async (store) => {
          const fake = createFakeHasher();
          const directory = createMemoryAccounts();
          const release: (() => void)[] = [];
          let held = false;
          const h = harness(store, {
            accounts: directory.accounts,
            limits: { failedGuesses: { passwords: 9 } },
            methods: {
              password: {
                storage: directory.passwords,
                hashing: { concurrency: 1, maxWaiting: 10, maxPerSite: 2, maxWaitMs: 8_000 },
                hasher: {
                  hash: (password) => fake.hash(password),
                  verify: async (password, hash) => {
                    if (held) await new Promise<void>((resolve) => release.push(resolve));
                    return fake.verify(password, hash);
                  },
                },
              },
            },
          });
          const email = newEmail();
          const password = "a long first password";
          directory.add(email, { passwordHash: await fake.hash(password) });
          const tryFrom = (ip: string, address = newEmail(), given = "a stranger") =>
            h.auth.signInWithPassword({ email: address, password: given, ip }).then(
              () => "in",
              (error: { code: string }) => error.code,
            );
          const inSite = (network: number) => tryFrom(`2001:db8:7:${network}::1`);
          const letGo = () => {
            held = false;
            for (const done of release.splice(0)) done();
          };

          // One /48: one hashing, two waiting, its other networks turned away at once. Another site still waits its turn.
          held = true;
          const burst = [0, 1, 2].map(inSite);
          await Bun.sleep(100);
          const atOnce = Promise.race([inSite(9), Bun.sleep(500).then(() => "waiting")]);
          expect(await atOnce).toBe("rate_limited");
          const elsewhere = tryFrom(newIpv4(), email, password);
          await Bun.sleep(100);
          letGo();
          expect(await elsewhere).toBe("in");
          await Promise.all(burst);

          // Its places came back. Once others fill the queue, whoever is turned away from the address is charged nothing.
          held = true;
          const crowd = [0, 1, 2].map(inSite);
          await Bun.sleep(100);
          crowd.push(...Array.from({ length: 8 }, () => tryFrom(newIpv4())));
          await Bun.sleep(100);
          for (let time = 0; time < 12; time++)
            expect(await tryFrom(newIpv4(), email)).toBe("rate_limited");
          letGo();
          expect(await Promise.all(crowd)).toEqual(Array(11).fill("invalid_credentials"));
          expect(await tryFrom(newIpv4(), email, password)).toBe("in");
        }));

      test("password tries are limited, never block a code or a reset, and a success forgets them", () =>
        withAuth(async (h) => {
          const { email, password } = await addWithPassword(h);
          const ip = newIpv4();
          const attempt = (given: string) =>
            h.auth.signInWithPassword({ email, password: given, ip });
          for (let tries = 0; tries < 9; tries++) await refusal(attempt("a wrong password"));
          await attempt(password);
          for (let tries = 0; tries < 10; tries++)
            expect((await refusal(attempt("a wrong password"))).code).toBe("invalid_credentials");
          expect((await refusal(attempt(password))).code).toBe("rate_limited");

          await h.auth.verifyCode({ email, ...(await askForCode(h, email, { ip })) });
          const reset = await askForCode(h, email, { ip, purpose: "password-reset" });
          await h.auth.resetPassword({ email, ...reset, newPassword: "another long password" });
          await attempt("another long password");
        }));
    });

    describe("passwords", () => {
      test("unknown, no password, inactive, wrong password and an unreadable stored value answer the same", () =>
        withAuth(async (h) => {
          const wrong = await addWithPassword(h);
          const inactive = await addWithPassword(h);
          h.directory.update(inactive.account.id, { active: false });
          const bare = newEmail();
          h.directory.add(bare);
          const marker = newEmail();
          h.directory.add(marker, { passwordHash: "!unusable!" });
          const cases = [
            { email: newEmail(), password: "any long password" },
            { email: bare, password: "any long password" },
            { email: inactive.email, password: inactive.password },
            { email: wrong.email, password: "not the password" },
            { email: wrong.email, password: "" },
            { email: wrong.email, password: "x".repeat(5_000) },
          ];
          const answers = [];
          for (const given of cases) {
            h.hasher.verifications = 0;
            answers.push(await refusal(h.auth.signInWithPassword({ ...given, ip: newIpv4() })));
            expect(h.hasher.verifications).toBe(1);
          }
          answers.push(
            await refusal(
              h.auth.signInWithPassword({ email: marker, password: "!unusable!", ip: newIpv4() }),
            ),
          );
          for (const answer of answers) expect(answer).toEqual(answers[0] as (typeof answers)[0]);
          expect(answers[0]?.code).toBe("invalid_credentials");
          await h.auth.signInWithPassword({
            email: wrong.email,
            password: wrong.password,
            ip: newIpv4(),
          });
        }));

      test("a second step of the application's own gets no session before it, and none if the account changed meanwhile", () =>
        withAuth(async (h) => {
          const { email, password, account } = await addWithPassword(h);
          const check = (given: string) =>
            h.auth.verifyPassword({ email, password: given, ip: newIpv4() });
          expect((await refusal(check("a wrong password"))).code).toBe("invalid_credentials");
          const checked = await check(password);
          expect(h.calls.map((call) => call.method)).not.toContain("insertSession");
          const issued = await h.auth.openSession(checked);
          expect((await h.auth.authenticate(issued.token))?.account.id).toBe(account.id);

          const beforeSignOut = await check(password);
          await h.auth.endAllSessions(account.id);
          expect((await refusal(h.auth.openSession(beforeSignOut))).code).toBe("unauthenticated");
          const beforeDisable = await check(password);
          h.directory.update(account.id, { active: false });
          expect((await refusal(h.auth.openSession(beforeDisable))).code).toBe("unauthenticated");
        }));

      test("an account has a bounded number of second steps started, which only its password can use up", () =>
        withStore(async (store) => {
          const h = harness(store, { limits: { secondStepsPerAccount: 3 } });
          const { email, password } = await addWithPassword(h);
          const check = (given: string, knownBrowser: string | null = null) =>
            h.auth.verifyPassword({ email, password: given, ip: newIpv4(), knownBrowser });
          const first = await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
          for (let time = 0; time < 5; time++) await refusal(check("a wrong password"));
          for (let time = 0; time < 3; time++) await check(password);
          expect((await refusal(check(password))).code).toBe("rate_limited");
          await check(password, first.knownBrowser.token);
        }));

      test("resetting ends the other sessions, signs this browser in and retires the old password", () =>
        withAuth(async (h) => {
          const { email, password } = await addWithPassword(h);
          const before = await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
          const reset = await askForCode(h, email, { purpose: "password-reset" });
          const after = await h.auth.resetPassword({
            email,
            ...reset,
            newPassword: "another long password",
          });
          expect(await h.auth.authenticate(before.token)).toBeNull();
          expect(await h.auth.authenticate(after.token)).not.toBeNull();
          await refusal(h.auth.signInWithPassword({ email, password, ip: newIpv4() }));
          await h.auth.signInWithPassword({
            email,
            password: "another long password",
            ip: newIpv4(),
          });
        }));

      test("a refused new password does not spend the reset code", () =>
        withAuth(async (h) => {
          const { email } = await addWithPassword(h);
          const reset = await askForCode(h, email, { purpose: "password-reset" });
          for (let attempt = 0; attempt < 6; attempt++)
            expect(
              (await refusal(h.auth.resetPassword({ email, ...reset, newPassword: "short" }))).code,
            ).toBe("weak_password");
          await h.auth.resetPassword({ email, ...reset, newPassword: "another long password" });
        }));

      test("a sign-in that read the old password while a reset happened gets no session", () =>
        withAuth(async (h) => {
          const { email, password } = await addWithPassword(h);
          const reset = await askForCode(h, email, { purpose: "password-reset" });
          h.after.findPassword = async () => {
            await h.auth.resetPassword({ email, ...reset, newPassword: "another long password" });
          };
          expect(
            (await refusal(h.auth.signInWithPassword({ email, password, ip: newIpv4() }))).code,
          ).toBe("invalid_credentials");
        }));

      test("the new password is in place before the sessions are ended", () =>
        withAuth(async (h) => {
          const { email, password } = await addWithPassword(h);
          const reset = await askForCode(h, email, { purpose: "password-reset" });
          let outcome = "not run";
          h.after.bumpEpoch = async () => {
            // Someone holding the old password signs in the instant the epoch moved.
            outcome = await h.auth.signInWithPassword({ email, password, ip: newIpv4() }).then(
              () => "signed in",
              () => "refused",
            );
          };
          await h.auth.resetPassword({ email, ...reset, newPassword: "another long password" });
          expect(outcome).toBe("refused");
        }));

      // A stolen session and the leaked password, against the owner taking the account back at the same moment.
      async function thief(h: Harness) {
        const { email, password, account } = await addWithPassword(h);
        const stolen = await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
        const change = () =>
          h.auth.setPassword({
            sessionToken: stolen.token,
            currentPassword: password,
            newPassword: "the password of the thief",
            ip: newIpv4(),
          });
        const stored = () => h.directory.passwords.findByEmail(email);
        return { email, password, account, change, stored };
      }

      test("a reset overtaken by ending every session or disabling the account writes nothing", () =>
        withAuth(async (h) => {
          const overtakers = [
            (id: string) => h.auth.endAllSessions(id),
            async (id: string) => h.directory.update(id, { active: false }),
          ];
          for (const overtake of overtakers) {
            const { email, password, account } = await addWithPassword(h);
            const reset = await askForCode(h, email, { purpose: "password-reset" });
            h.after.hashPassword = async () => {
              await overtake(account.id);
            };
            const change = h.auth.resetPassword({
              email,
              ...reset,
              newPassword: "a password written too late",
            });
            expect((await refusal(change)).code).toBe("invalid_code");
            expect(await h.directory.passwords.findByEmail(email)).toBe(
              await h.hasher.hash(password),
            );
          }
        }));

      test("a reset overtaken by another reset writes nothing: its code was asked before", () =>
        withAuth(async (h) => {
          const { email } = await addWithPassword(h);
          const first = await askForCode(h, email, { purpose: "password-reset" });
          const late = await askForCode(h, email, { purpose: "password-reset" });
          let winner: IssuedSession | undefined;
          h.after.hashPassword = async () => {
            winner = await h.auth.resetPassword({
              email,
              ...first,
              newPassword: "the first reset",
            });
          };
          const change = h.auth.resetPassword({ email, ...late, newPassword: "written too late" });
          expect((await refusal(change)).code).toBe("invalid_code");
          expect(await h.auth.authenticate(winner?.token)).not.toBeNull();
          expect(await h.directory.passwords.findByEmail(email)).toBe(
            await h.hasher.hash("the first reset"),
          );
        }));

      test("a password change in flight when the owner resets never outlives the reset", () =>
        withAuth(async (h) => {
          const { email, change, stored } = await thief(h);
          const asked = await askForCode(h, email, { purpose: "password-reset" });
          let reset: Promise<IssuedSession> | undefined;
          h.before.savePassword = async () => {
            reset = h.auth.resetPassword({
              email,
              ...asked,
              newPassword: "the password of the owner",
            });
            // Long enough to run whole, were nothing holding it back.
            await Bun.sleep(50);
          };
          const changed = await change().catch(() => null);
          const owner = await (reset as Promise<IssuedSession>);
          expect(await stored()).toBe(await h.hasher.hash("the password of the owner"));
          expect(await h.auth.authenticate(changed?.token)).toBeNull();
          expect(await h.auth.authenticate(owner.token)).not.toBeNull();
        }));

      test("a password change in flight when every session is ended leaves no session behind", () =>
        withAuth(async (h) => {
          const { account, change } = await thief(h);
          let ended: Promise<number> | undefined;
          h.before.savePassword = async () => {
            ended = h.auth.endAllSessions(account.id);
            await Bun.sleep(50);
          };
          const changed = await change().catch(() => null);
          await ended;
          expect(await h.auth.authenticate(changed?.token)).toBeNull();
        }));

      test("a password change asked while every session is being ended is refused", () =>
        withAuth(async (h) => {
          const { account, change, stored, password } = await thief(h);
          let changed: Promise<IssuedSession | null> | undefined;
          h.before.bumpEpoch = async () => {
            changed = change().catch(() => null);
            await Bun.sleep(50);
          };
          await h.auth.endAllSessions(account.id);
          expect(await changed).toBeNull();
          expect(await stored()).toBe(await h.hasher.hash(password));
        }));

      test("a change that stalled past half of its lease writes nothing", () =>
        withAuth(async (h) => {
          const { change, stored, password } = await thief(h);
          h.after.lockAccount = async () => h.advance(40_000);
          expect((await refusal(change())).code).toBe("rate_limited");
          expect(await stored()).toBe(await h.hasher.hash(password));
        }));

      test("a session alone cannot give an account its first password; the code from the e-mail can", () =>
        withAuth(async (h) => {
          const { email, token } = await signIn(h);
          const elsewhere = await signIn(h, email);
          const newPassword = "the first password of all";
          const fromSession = h.auth.setPassword({
            sessionToken: token,
            newPassword,
            ip: newIpv4(),
          });
          expect((await refusal(fromSession)).code).toBe("code_required");
          expect(await h.directory.passwords.findByEmail(email)).toBeNull();
          expect(await h.auth.authenticate(elsewhere.token)).not.toBeNull();

          const reset = await askForCode(h, email, { purpose: "password-reset" });
          await h.auth.resetPassword({ email, ...reset, newPassword });
          await h.auth.signInWithPassword({ email, password: newPassword, ip: newIpv4() });
        }));

      test("changing a password needs the current one, ends the other sessions and replaces this one", () =>
        withAuth(async (h) => {
          const { email, password } = await addWithPassword(h);
          const mine = await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
          const other = await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
          const change = (currentPassword: string) =>
            h.auth.setPassword({
              sessionToken: mine.token,
              currentPassword,
              newPassword: "another long password",
              ip: newIpv4(),
            });
          expect(await refusal(change("not the password"))).toMatchObject({
            code: "invalid_credentials",
            field: "currentPassword",
          });
          const fresh = await change(password);
          expect(fresh.token).not.toBe(mine.token);
          expect(await h.auth.authenticate(mine.token)).toBeNull();
          expect(await h.auth.authenticate(other.token)).toBeNull();
          expect(await h.auth.authenticate(fresh.token)).not.toBeNull();
        }));

      test("guessing the current password from a stolen session is limited", () =>
        withAuth(async (h) => {
          const session = await signIn(h);
          await h.directory.passwords.save(
            session.account.id,
            await h.hasher.hash("the real one!"),
          );
          const ip = newIpv4();
          const guess = () =>
            h.auth.setPassword({
              sessionToken: session.token,
              currentPassword: "not the password",
              newPassword: "another long password",
              ip,
            });
          for (let tries = 0; tries < 10; tries++) await refusal(guess());
          expect((await refusal(guess())).code).toBe("rate_limited");
        }));

      test("a session ended while the new password was being hashed changes nothing", () =>
        withAuth(async (h) => {
          const { email, password, account } = await addWithPassword(h);
          const mine = await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
          h.after.hashPassword = async () => {
            await h.auth.endAllSessions(account.id);
          };
          expect(
            (
              await refusal(
                h.auth.setPassword({
                  sessionToken: mine.token,
                  currentPassword: password,
                  newPassword: "another long password",
                  ip: newIpv4(),
                }),
              )
            ).code,
          ).toBe("unauthenticated");
          await h.auth.signInWithPassword({ email, password, ip: newIpv4() });
        }));
    });

    describe("sessions", () => {
      test("a session slides while used, dies when idle and never outlives its absolute limit", () =>
        withStore(async (store) => {
          const h = harness(store, {
            sessions: {
              idleMs: 60 * MINUTE,
              absoluteMs: 150 * MINUTE,
              touchEveryMs: MINUTE,
            },
          });
          const busy = await signIn(h);
          for (const minutes of [50, 50, 49]) {
            h.advance(minutes * MINUTE);
            expect(await h.auth.authenticate(busy.token)).not.toBeNull();
          }
          h.advance(2 * MINUTE);
          expect(await h.auth.authenticate(busy.token)).toBeNull();

          const idle = await signIn(h);
          h.advance(61 * MINUTE);
          expect(await h.auth.authenticate(idle.token)).toBeNull();
        }));

      test("opening more sessions than an account may hold ends the least recently used", () =>
        withStore(async (store) => {
          const h = harness(store, { sessions: { maxPerAccount: 2 } });
          const first = await signIn(h);
          h.advance(MINUTE);
          const second = await signIn(h, first.email);
          h.advance(MINUTE);
          const third = await signIn(h, first.email);
          expect(await h.auth.authenticate(first.token)).toBeNull();
          for (const kept of [second, third])
            expect(await h.auth.authenticate(kept.token)).not.toBeNull();
        }));

      test("signing out ends that session only; ending all ends every one of that account", () =>
        withAuth(async (h) => {
          const first = await signIn(h);
          const second = await signIn(h, first.email);
          const third = await signIn(h, first.email);
          const stranger = await signIn(h);
          await h.auth.signOut(first.token);
          expect(await h.auth.authenticate(first.token)).toBeNull();
          expect(await h.auth.authenticate(second.token)).not.toBeNull();
          expect(await h.auth.endAllSessions(first.account.id)).toBe(2);
          expect(await h.auth.authenticate(second.token)).toBeNull();
          expect(await h.auth.authenticate(third.token)).toBeNull();
          expect(await h.auth.authenticate(stranger.token)).not.toBeNull();
        }));

      test("a session ended by the id authenticate answered leaves the others of the account", () =>
        withAuth(async (h) => {
          const first = await signIn(h);
          const second = await signIn(h, first.email);
          const session = await h.auth.authenticate(first.token);
          await h.auth.signOutSession(session?.sessionId ?? "");
          expect(await h.auth.authenticate(first.token)).toBeNull();
          expect(await h.auth.authenticate(second.token)).not.toBeNull();
        }));

      test("an epoch raised by the application, or an inactive account, ends the session at once", () =>
        withAuth(async (h) => {
          const raised = await signIn(h);
          await h.directory.accounts.bumpEpoch(raised.account.id);
          expect(await h.auth.authenticate(raised.token)).toBeNull();

          const disabled = await signIn(h);
          h.directory.update(disabled.account.id, { active: false });
          expect(await h.auth.authenticate(disabled.token)).toBeNull();
          expect(await h.auth.authenticate("not-a-token")).toBeNull();
          expect(await h.auth.authenticate(null)).toBeNull();
        }));

      test("a sign-in in flight while the account is signed out everywhere or disabled is refused", () =>
        withAuth(async (h) => {
          const interruptions = [
            (id: string) => h.auth.endAllSessions(id),
            (id: string) => h.directory.accounts.bumpEpoch(id),
            async (id: string) => h.directory.update(id, { active: false }),
          ];
          for (const interrupt of interruptions) {
            const { email, password, account } = await addWithPassword(h);
            const asked = await askForCode(h, email);
            h.after.insertSession = async () => {
              await interrupt(account.id);
            };
            await refusal(h.auth.verifyCode({ email, ...asked }));
            h.directory.update(account.id, { active: true });
            h.after.insertSession = async () => {
              await interrupt(account.id);
            };
            await refusal(h.auth.signInWithPassword({ email, password, ip: newIpv4() }));
          }
          // No row left behind is usable: the application sees no live session.
          const inserted = h.calls.filter((call) => call.method === "insertSession");
          expect(inserted).toHaveLength(6);
          for (const call of inserted) {
            const [record] = call.args as [SessionRecord];
            expect((await h.store.findSession(record.tokenHash))?.revokedAt).not.toBeNull();
          }
        }));
    });
  });
}
