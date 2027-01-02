// The declaration of `defineAuth`, checked at boot: every refusal says what to change.
import { AuthDeclarationError } from "./errors.ts";
import { isFake } from "./fakes.ts";
import type { GatePolicy } from "./gate.ts";
import { SITE_PREFIX } from "./network.ts";
import type {
  AccountDirectory,
  AccountRef,
  AttemptQuota,
  AuthStore,
  CodeDelivery,
  PasswordHasher,
  PasswordStorage,
} from "./types.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 3_600_000;
const DAY = 24 * 60 * MINUTE;

export interface CodePolicy {
  /** Digits of a code (7 to 12, default 8). */
  digits: number;
  /** Default 10 minutes. */
  validForMs: number;
  /** Wrong tries one code accepts before it is dead, even for the right digits (1 to 10, default 5). */
  maxAttempts: number;
}

export interface SessionPolicy {
  /** A session ends after this long without use (sliding). Default 7 days. */
  idleMs: number;
  /** ...and never lives longer than this, however busy. Default 30 days. */
  absoluteMs: number;
  /** How often a busy session writes its last-seen time. Default 5 minutes. */
  touchEveryMs: number;
  /** Live sessions one account holds; opening another ends the least recently used. Default 20. */
  maxPerAccount: number;
}

export type RequestLimit = Omit<AttemptQuota, "since" | "repeatSince"> & { windowMs: number };

export interface AuthLimits {
  /** IPv6 prefix that counts as one network (48 to 64, default 64). */
  ipv6NetworkPrefix: number;
  /** Code requests, counted apart for sign-in and for password reset. */
  codeRequests: RequestLimit;
  /** Password checks: sign-in and the current password of a change. */
  passwordAttempts: RequestLimit;
  /** Correct `verifyPassword` calls per account in one password window: each may start a second step of yours. */
  secondStepsPerAccount: number;
  /**
   * Code e-mails one address is sent in an hour, both purposes. A browser that signed in before has as much again. Each
   * code brings one try of its own, so boot counts this in the chance of guessing one.
   */
  codesPerHour: number;
  /**
   * How much of that hour's mail one network may ask for, so that one sender cannot use an address's hour up. Default: all of
   * it (`codesPerHour`).
   */
  codesPerHourPerNetwork: number;
  failedGuesses: GuessBudget;
}

/**
 * Wrong codes and wrong passwords one address takes over a long window, across every code asked and every network. The
 * first try of each mailed code is not counted here; `limits.codesPerHour` is what bounds those. A browser that signed
 * in before has as much again for itself.
 */
export interface GuessBudget {
  /** Default 24 hours. */
  windowMs: number;
  /** Default 30. Boot refuses a budget whose chance of being guessed within 30 days passes 1 in 1,000. */
  codes: number;
  /** Default 100. */
  passwords: number;
}

export interface PasswordMethod {
  storage: PasswordStorage;
  /** Shortest new password accepted (8 or more, default 10). */
  minLength?: number;
  /** Extra rule for new passwords. Return false to refuse (`weak_password`). */
  check?: (password: string, context: { email: string }) => boolean;
  /** Default: `Bun.password` with argon2id. */
  hasher?: PasswordHasher;
  /** Password hashing running at once in this process (default 4, 64 waiting of which 4 per site, 5 seconds). */
  hashing?: Partial<GatePolicy>;
}

export interface AuthDeclaration<Account extends AccountRef = AccountRef> {
  /** At least 32 random characters; keys the hashes of codes, addresses and networks. Changing it drops pending codes and counters. */
  secret: string;
  store: AuthStore;
  accounts: AccountDirectory<Account>;
  /** Which ways of signing in are on: `code: true`, `password: { storage }`, or both. */
  methods: { code?: boolean; password?: PasswordMethod };
  /** Hands a code to the person. Runs after the answer; queue the message here instead of sending it inline. */
  deliverCode: (delivery: CodeDelivery) => void | Promise<void>;
  codes?: Partial<CodePolicy>;
  sessions?: Partial<SessionPolicy>;
  limits?: {
    ipv6NetworkPrefix?: number;
    codeRequests?: Partial<RequestLimit>;
    passwordAttempts?: Partial<RequestLimit>;
    secondStepsPerAccount?: number;
    codesPerHour?: number;
    codesPerHourPerNetwork?: number;
    failedGuesses?: Partial<GuessBudget>;
  };
  /** Tests only: accept the fake hasher and the fake delivery. Refused whenever `NODE_ENV` is `production`. */
  allowFakes?: boolean;
  /** A delivery or a clean-up failed after the answer. The delivery error never carries the address or the code. */
  onError?: (
    error: unknown,
    context: { during: "delivery" | "purge" | "password-verify" | "release" },
  ) => void;
  /** Only for tests: the clock every expiry and window reads. */
  now?: () => Date;
}

export const DEFAULT_CODE_POLICY: CodePolicy = {
  digits: 8,
  validForMs: 10 * MINUTE,
  maxAttempts: 5,
};

export const DEFAULT_SESSION_POLICY: SessionPolicy = {
  idleMs: 7 * DAY,
  absoluteMs: 30 * DAY,
  touchEveryMs: 5 * MINUTE,
  maxPerAccount: 20,
};

export const DEFAULT_LIMITS: AuthLimits = {
  ipv6NetworkPrefix: 64,
  codeRequests: {
    windowMs: 15 * MINUTE,
    maxPerEmailFromNetwork: 5,
    maxPerNetwork: 20,
    maxPerSite: 100,
    maxPerEmailForRepeats: 15,
    maxPerEmail: 50,
  },
  passwordAttempts: {
    windowMs: 15 * MINUTE,
    maxPerEmailFromNetwork: 10,
    maxPerNetwork: 50,
    maxPerSite: 200,
    maxPerEmailForRepeats: 20,
    maxPerEmail: 100,
  },
  secondStepsPerAccount: 10,
  codesPerHour: 5,
  codesPerHourPerNetwork: 5,
  failedGuesses: { windowMs: DAY, codes: 30, passwords: 100 },
};

/** The highest chance, over 30 days, that someone trying as much as is allowed guesses one account's code. */
const MAX_CODE_GUESS_CHANCE = 0.001;

export const DEFAULT_MIN_PASSWORD_LENGTH = 10;

export const DEFAULT_HASHING_POLICY: GatePolicy = {
  concurrency: 4,
  maxWaiting: 64,
  maxPerSite: 4,
  maxWaitMs: 5 * SECOND,
};

function fail(message: string): never {
  throw new AuthDeclarationError(`defineAuth: ${message}`);
}

function assertKeys(where: string, value: object, known: readonly string[]): void {
  for (const key of Object.keys(value))
    if (!known.includes(key))
      fail(`unknown key "${key}" in ${where}. Use one of: ${known.join(", ")}.`);
}

function assertMethodsOf(where: string, value: unknown, methods: readonly string[]): void {
  for (const method of methods)
    if (typeof (value as Record<string, unknown> | undefined)?.[method] !== "function")
      fail(`${where}.${method} must be a function.`);
}

function readGuessBudget(given: Partial<GuessBudget> | undefined): GuessBudget {
  assertKeys("limits.failedGuesses", given ?? {}, Object.keys(DEFAULT_LIMITS.failedGuesses));
  const budget = { ...DEFAULT_LIMITS.failedGuesses, ...given };
  integer("limits.failedGuesses.windowMs", budget.windowMs, HOUR, 30 * DAY);
  integer("limits.failedGuesses.codes", budget.codes, 3, 10_000);
  integer("limits.failedGuesses.passwords", budget.passwords, 3, 100_000);
  return budget;
}

function checkGuessChance(digits: number, budget: GuessBudget, codesPerHour: number): void {
  const budgeted = budget.codes * Math.ceil((30 * DAY) / budget.windowMs);
  // A code's first try is outside the budget, so every code that may be mailed adds one.
  const firstTries = codesPerHour * 24 * 30;
  // Doubled: a known browser has as much again of both, and its proof outlives sign-out and `endAllSessions`.
  const guesses = 2 * (budgeted + firstTries);
  if (guesses / 10 ** digits > MAX_CODE_GUESS_CHANCE)
    fail(
      `${guesses} wrong codes in 30 days (${firstTries} first tries of mailed codes and ${budgeted} from the budget, both twice for a former session holder whose browser proof lives on) against ${digits} digits is more than 1 chance in 1,000 of guessing one; raise codes.digits, or lower limits.codesPerHour or limits.failedGuesses.codes.`,
    );
}

/**
 * Catches filler (one character, a short word repeated), not a clever guess: the estimate is only what the characters used
 * suggest, set below the lowest that 32 random hexadecimal characters or digits reach. A shorter value passes its own bar.
 */
export function isFiller(secret: string, minBits = 70): boolean {
  const counts = new Map<string, number>();
  for (const character of secret) counts.set(character, (counts.get(character) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) bits -= count * Math.log2(count / secret.length);
  for (let period = 1; period <= secret.length / 2; period++)
    if (secret.slice(period) === secret.slice(0, -period)) return true;
  return bits < minBits;
}

function refuseFakes(declaration: AuthDeclaration): void {
  const { deliverCode, methods, allowFakes } = declaration;
  const found = [
    isFake(deliverCode) ? "deliverCode" : null,
    typeof methods.password === "object" && isFake(methods.password.hasher)
      ? "methods.password.hasher"
      : null,
  ].find((where) => where !== null);
  if (!found) return;
  if (Bun.env.NODE_ENV === "production")
    fail(`${found} is a test fake, refused when NODE_ENV is production. Use the real one.`);
  if (allowFakes !== true)
    fail(
      `${found} is a test fake. In a test, set allowFakes: true; anywhere else, use the real one.`,
    );
}

function integer(where: string, value: number, minimum: number, maximum: number): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum)
    fail(`${where} must be an integer from ${minimum} to ${maximum}, got ${value}.`);
  return value;
}

function requestLimit(
  where: string,
  base: RequestLimit,
  given: Partial<RequestLimit> | undefined,
): RequestLimit {
  assertKeys(where, given ?? {}, Object.keys(base));
  const limit = { ...base, ...given };
  for (const [key, value] of Object.entries(limit))
    if (key === "windowMs") integer(`${where}.${key}`, value, MINUTE, DAY);
    else integer(`${where}.${key}`, value, 1, 1_000_000);
  if (limit.maxPerEmailForRepeats > limit.maxPerEmail)
    fail(`${where}.maxPerEmailForRepeats cannot exceed ${where}.maxPerEmail.`);
  // Room above the repeats ceiling is what a person who has not asked yet is served from.
  if (limit.maxPerEmailFromNetwork >= limit.maxPerEmail)
    fail(
      `${where}.maxPerEmailFromNetwork must be below ${where}.maxPerEmail, or one sender alone can lock an address out.`,
    );
  return limit;
}

export function readDeclaration(declaration: AuthDeclaration) {
  assertKeys("the declaration", declaration, [
    "secret",
    "store",
    "accounts",
    "methods",
    "deliverCode",
    "codes",
    "sessions",
    "limits",
    "onError",
    "now",
    "allowFakes",
  ]);
  if (typeof declaration.secret !== "string" || declaration.secret.length < 32)
    fail(
      "secret must be at least 32 random characters (for example `openssl rand -base64 32`), kept out of the repository.",
    );
  if (isFiller(declaration.secret))
    fail(
      "secret looks like filler (one character or a short word repeated). Use random bytes, for example `openssl rand -hex 32`.",
    );
  if (!declaration.store)
    fail(
      "store is missing. Use createPostgresAuthStore(sql) or, in tests, createMemoryAuthStore().",
    );
  assertMethodsOf("accounts", declaration.accounts, ["findByEmail", "findById", "bumpEpoch"]);
  const methods = declaration.methods ?? {};
  assertKeys("methods", methods, ["code", "password"]);
  refuseFakes(declaration);
  if (methods.code !== undefined && typeof methods.code !== "boolean")
    fail("methods.code is true or false. Put digits, validity and tries in the `codes` key.");
  if (!methods.code && !methods.password)
    fail(
      "no way to sign in is on. Set methods.code: true, methods.password: { storage }, or both.",
    );
  const password = methods.password;
  if (password) {
    assertKeys("methods.password", password, [
      "storage",
      "minLength",
      "check",
      "hasher",
      "hashing",
    ]);
    assertKeys(
      "methods.password.hashing",
      password.hashing ?? {},
      Object.keys(DEFAULT_HASHING_POLICY),
    );
    assertMethodsOf("methods.password.storage", password.storage, ["findByEmail", "save"]);
    if (password.hasher)
      assertMethodsOf("methods.password.hasher", password.hasher, ["hash", "verify"]);
  }
  if (typeof declaration.deliverCode !== "function")
    fail(
      "deliverCode is missing: codes are how people sign in and reset passwords. Queue the e-mail there.",
    );

  assertKeys("codes", declaration.codes ?? {}, Object.keys(DEFAULT_CODE_POLICY));
  const codes = { ...DEFAULT_CODE_POLICY, ...declaration.codes };
  integer("codes.digits", codes.digits, 7, 12);
  integer("codes.maxAttempts", codes.maxAttempts, 1, 10);
  integer("codes.validForMs", codes.validForMs, MINUTE, 60 * MINUTE);

  assertKeys("sessions", declaration.sessions ?? {}, Object.keys(DEFAULT_SESSION_POLICY));
  const sessions = { ...DEFAULT_SESSION_POLICY, ...declaration.sessions };
  integer("sessions.idleMs", sessions.idleMs, MINUTE, 365 * DAY);
  integer("sessions.absoluteMs", sessions.absoluteMs, sessions.idleMs, 365 * DAY);
  integer("sessions.touchEveryMs", sessions.touchEveryMs, 0, Math.floor(sessions.idleMs / 2));
  integer("sessions.maxPerAccount", sessions.maxPerAccount, 1, 1_000);

  assertKeys("limits", declaration.limits ?? {}, Object.keys(DEFAULT_LIMITS));
  const codesPerHour = integer(
    "limits.codesPerHour",
    declaration.limits?.codesPerHour ?? DEFAULT_LIMITS.codesPerHour,
    1,
    100_000,
  );
  const limits: AuthLimits = {
    ipv6NetworkPrefix: integer(
      "limits.ipv6NetworkPrefix",
      declaration.limits?.ipv6NetworkPrefix ?? DEFAULT_LIMITS.ipv6NetworkPrefix,
      SITE_PREFIX,
      64,
    ),
    codeRequests: requestLimit(
      "limits.codeRequests",
      DEFAULT_LIMITS.codeRequests,
      declaration.limits?.codeRequests,
    ),
    passwordAttempts: requestLimit(
      "limits.passwordAttempts",
      DEFAULT_LIMITS.passwordAttempts,
      declaration.limits?.passwordAttempts,
    ),
    secondStepsPerAccount: integer(
      "limits.secondStepsPerAccount",
      declaration.limits?.secondStepsPerAccount ?? DEFAULT_LIMITS.secondStepsPerAccount,
      1,
      10_000,
    ),
    codesPerHour,
    codesPerHourPerNetwork: integer(
      "limits.codesPerHourPerNetwork",
      declaration.limits?.codesPerHourPerNetwork ?? codesPerHour,
      1,
      codesPerHour,
    ),
    failedGuesses: readGuessBudget(declaration.limits?.failedGuesses),
  };
  checkGuessChance(codes.digits, limits.failedGuesses, limits.codesPerHour);

  const hashing = { ...DEFAULT_HASHING_POLICY, ...password?.hashing };
  integer("methods.password.hashing.concurrency", hashing.concurrency, 1, 64);
  integer("methods.password.hashing.maxWaiting", hashing.maxWaiting, 0, 10_000);
  integer("methods.password.hashing.maxPerSite", hashing.maxPerSite, 1, 10_000);
  integer("methods.password.hashing.maxWaitMs", hashing.maxWaitMs, 1, MINUTE);

  return {
    codes,
    sessions,
    limits,
    hashing,
    hasCode: methods.code === true,
    password: password
      ? {
          ...password,
          minLength: integer(
            "methods.password.minLength",
            password.minLength ?? DEFAULT_MIN_PASSWORD_LENGTH,
            8,
            128,
          ),
        }
      : null,
  };
}
